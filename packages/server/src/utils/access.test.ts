import type { AccessMeta, AccessSpec } from '@hyllahq/api-types/accessMeta';
import { contract } from '@hyllahq/api-types/contract';
import { grantsOf } from '@hyllahq/api-types/permissions';
import { describe, expect, it } from 'vitest';
import { enforceAccess } from './access';

type Leaf = {
  key: string;
  method: string;
  path: string;
  access: AccessSpec | undefined;
};

const walk = (node: unknown, path: string[] = []): Leaf[] => {
  const procedure = (node as Record<string, unknown>)['~orpc'] as
    | { route: { method: string; path: string }; meta?: AccessMeta }
    | undefined;
  if (procedure) {
    return [
      {
        key: path.join('.'),
        method: procedure.route.method ?? 'GET',
        path: procedure.route.path ?? '',
        access: procedure.meta?.access
      }
    ];
  }
  return Object.entries(node as object).flatMap(([name, child]) => walk(child, [...path, name]));
};

const procedures = walk(contract);

/** Served before sign-in, so the server does not check them. */
const PUBLIC = [
  'auth.config',
  'auth.login',
  'auth.logout',
  'auth.refresh',
  'dev.config',
  'dev.listUsers',
  'dev.switchUser',
  'health',
  // Reached from emailed links, or to ask for one
  'invitations.accept',
  'invitations.decline',
  'invitations.lookup',
  'passwordReset.complete',
  'passwordReset.lookup',
  'passwordReset.request'
];

describe('access rules on the contract', () => {
  it('finds the procedures', () => {
    expect(procedures.length).toBeGreaterThan(100);
  });

  it('gives every procedure an access rule', () => {
    expect(procedures.filter(p => p.access === undefined).map(p => p.key)).toEqual([]);
  });

  it('makes only the sign-in and operational procedures public', () => {
    expect(
      procedures
        .filter(p => p.access === 'public')
        .map(p => p.key)
        .sort()
    ).toEqual([...PUBLIC].sort());
  });

  it('never lets a view capability authorise a change', () => {
    const viewOnly = ['workspace.view', 'data.view', 'audit.view'];
    // Not GET, since each call starts a job, but the job only reads what the caller can see
    const readOnlyJobs = [
      'transfers.exports.start',
      'audit.exports.create',
      'channelIssues.exports.create'
    ];
    // Not GET, since up to 500 ids or identifiers, a set of criteria or a draft of a field do not fit in a URL; they only read
    const readOnlyLookups = [
      'records.lookup',
      'categories.previewRule',
      'catalogs.previewRule',
      'channels.previewCriteria',
      'channels.previewField',
      'deliveries.previewColumn'
    ];
    // A webhook belongs to its owner and sees no more than they can; it changes no workspace data
    const ownWebhooks = (key: string) => key.startsWith('webhooks.');
    // Reading one's own notifications marks them read; it changes no workspace data
    const ownNotifications = (key: string) => key.startsWith('notifications.');
    // A saved view is its maker's list filter, also when shared; it changes no workspace data
    const ownViews = (key: string) => key.startsWith('savedViews.');
    const ownChannelWatch = (p: (typeof procedures)[number]) =>
      p.key === 'releases.rollback.setWatch' &&
      typeof p.access === 'object' &&
      p.access.session === true;
    // Anyone who can read a record may discuss it (#181); it changes no workspace data. The
    // handlers hold each thread to what the caller can see, and refuse API tokens
    const ownComments = (p: (typeof procedures)[number]) =>
      [
        'comments.create',
        'comments.reply',
        'comments.setResolved',
        'comments.follow',
        'comments.setNotificationLevel'
      ].includes(p.key) &&
      typeof p.access === 'object' &&
      p.access.session === true;
    const offenders = procedures.filter(
      p =>
        p.method !== 'GET' &&
        typeof p.access === 'object' &&
        viewOnly.includes(p.access.capability) &&
        !readOnlyJobs.includes(p.key) &&
        !readOnlyLookups.includes(p.key) &&
        !ownWebhooks(p.key) &&
        !ownNotifications(p.key) &&
        !ownViews(p.key) &&
        !ownChannelWatch(p) &&
        !ownComments(p)
    );
    expect(offenders.map(p => p.key)).toEqual([]);
  });

  it('asks for a capability on every workspace path', () => {
    const offenders = procedures.filter(
      p => p.path.startsWith('/workspaces/{workspace}') && typeof p.access !== 'object'
    );
    expect(offenders.map(p => p.key)).toEqual([]);
  });

  it('keeps users, jobs and the member list to the people that manage them', () => {
    const rule = (key: string) => procedures.find(p => p.key === key)?.access;
    expect(rule('users.create')).toBe('admin');
    expect(rule('jobs.runs.cancel')).toBe('admin');
    expect(rule('members.set')).toEqual({ capability: 'members.manage' });
    expect(rule('audit.list')).toEqual({ capability: 'audit.view' });
  });
});

describe('enforceAccess', () => {
  const run = async (
    meta: AccessMeta | undefined,
    context: { user?: { is_admin: boolean }; access?: unknown }
  ) => {
    let reached = false;
    const middleware = enforceAccess as unknown as (options: unknown) => Promise<unknown>;
    try {
      await middleware({
        context: { event: { context: context } },
        procedure: { '~orpc': { meta } },
        path: ['test'],
        next: async () => {
          reached = true;
          return {};
        }
      });
    } catch (error) {
      return { reached, code: (error as { code?: string }).code };
    }
    return { reached, code: null };
  };
  const member = { user: { is_admin: false } };
  const viewer = {
    ...member,
    access: { isAdmin: false, grants: grantsOf(['viewer']) }
  };

  it('refuses a procedure that declares nothing', async () => {
    expect(await run(undefined, viewer)).toEqual({
      reached: false,
      code: 'FORBIDDEN'
    });
    expect(await run({}, { user: { is_admin: true } })).toEqual({
      reached: false,
      code: 'FORBIDDEN'
    });
  });

  it('lets public procedures through without a user', async () => {
    expect(await run({ access: 'public' }, {})).toEqual({
      reached: true,
      code: null
    });
  });

  it('asks for a user on anything else', async () => {
    expect(await run({ access: 'authenticated' }, {})).toEqual({
      reached: false,
      code: 'UNAUTHORIZED'
    });
    expect(await run({ access: 'authenticated' }, member)).toEqual({
      reached: true,
      code: null
    });
  });

  it('lets only administrators through an admin procedure', async () => {
    expect(await run({ access: 'admin' }, member)).toEqual({
      reached: false,
      code: 'FORBIDDEN'
    });
    expect(await run({ access: 'admin' }, { user: { is_admin: true } })).toEqual({
      reached: true,
      code: null
    });
  });

  it('checks the capability the user holds in the workspace of the path', async () => {
    const view = { access: { capability: 'data.view' } } as const;
    const edit = { access: { capability: 'data.edit' } } as const;
    expect(await run(view, viewer)).toEqual({ reached: true, code: null });
    expect(await run(edit, viewer)).toEqual({
      reached: false,
      code: 'FORBIDDEN'
    });
    // A capability procedure outside a workspace path has nothing to check against
    expect(await run(view, member)).toEqual({
      reached: false,
      code: 'FORBIDDEN'
    });
  });
});

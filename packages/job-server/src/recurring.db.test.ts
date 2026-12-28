import type { DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { Notification } from '../../api-types/src/notificationsContract';
import type { RecurringDefinition, RecurringRun } from '../../api-types/src/recurringContract';
import type { Release, ReleaseCriteria } from '../../api-types/src/releasesContract';
import type {
  PublicationVersion,
  WorkspacePublication
} from '../../api-types/src/workspacePublicationsContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createRecurringJob } from '@hyllahq/server/domain/recurring/recurringJob';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createPublicationApplyJob } from '@hyllahq/server/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '@hyllahq/server/domain/workspacePublications/publicationCaptureJob';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
const recurring = `${base}/recurring`;
const password = 'correct horse';
const storage = createMemoryStorage();
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let nameId: string;
let shirt: string;
let shoe: string;
let target: DeliveryTarget;

const callAs = (cookie: string, method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
const call = (method: string, path: string, body?: unknown) => callAs(admin, method, path, body);
const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};
const post = <T = { id: string }>(path: string, body: unknown = {}) =>
  json<T>(call('POST', path, body));

const login = async (username: string) => {
  const session = await callAs('', 'POST', '/auth/login', { username, password });
  return session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

const poll = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createRecurringJob(db),
      createPublicationJob(db),
      createDeliveryJob(db, config),
      createPublicationCaptureJob(db),
      createPublicationApplyJob(db, storage)
    ],
    now: () => new Date(),
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Until releases are sent: a release looks at its deliveries every other second. */
const settle = async () => {
  for (let round = 0; round < 7; round++) {
    await poll();
    pass(3_000);
  }
};

const setName = (entity: string, value: string) =>
  json(call('PUT', `${base}/entities/${entity}/values/${nameId}/en/*/*`, { value }));

const bodyOf = (more: Record<string, unknown> = {}, subject: Record<string, unknown> = {}) => ({
  subject: {
    kind: 'release',
    channel: 'web',
    name: 'Daily',
    locale: 'en',
    selection: { entity_type_id: typeId, filter: {} },
    targets: [target.id],
    ...subject
  },
  recurrence: { type: 'daily', timeUtc: '04:00' },
  ...more
});
const create = (more?: Record<string, unknown>, subject?: Record<string, unknown>) =>
  post<RecurringDefinition>(recurring, bodyOf(more, subject));
const definitionOf = async (id: string) =>
  (await json<RecurringDefinition[]>(call('GET', recurring))).find(one => one.id === id)!;
const runsOf = async (id: string) =>
  (await json<{ items: RecurringRun[]; total: number }>(call('GET', `${recurring}/${id}/runs`)))
    .items;
/** Runs it now and gives what came of it. */
const run = async (id: string) => {
  await post(`${recurring}/${id}/run`);
  await settle();
  return (await runsOf(id))[0]!;
};
const inbox = async (cookie: string) =>
  (await json<{ items: Notification[] }>(callAs(cookie, 'GET', `${base}/notifications`))).items;

const addUser = async (username: string, capabilities: string[]) => {
  const now = new Date();
  const role = await post(`${base}/roles`, { label: username, capabilities });
  await db.auth.createUser({
    id: username,
    username,
    display_name: username,
    email: null,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_admin: false,
    is_active: true,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberRoles('default', username, [role.id], now)
  );
  return { role: role.id, cookie: await login(username) };
};
const PUBLISHER = ['workspace.view', 'data.view', 'schema.edit'];

const requireSignOff = async () => {
  const approver = await addUser('approver', ['workspace.view', 'data.view', 'data.approve']);
  await json(
    call('PUT', `${base}/release-policy`, {
      policy: { role_id: approver.role, above_products: null }
    })
  );
  return approver.cookie;
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Intervals follow the clock, so a run could otherwise be due in the middle of a test
  vi.setSystemTime(Date.UTC(2026, 0, 5, 12));
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    storage,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const code of ['en', 'sv']) await post(`${base}/locales`, { code, label: code });
  await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: ['en', 'sv'] });
  const group = await post(`${base}/attribute-groups`, { code: 'basic', label: 'Basic' });
  nameId = (
    await post(`${base}/attributes`, {
      code: 'name',
      label: 'name',
      type: 'text',
      config: {},
      group_ids: [group.id],
      localizable: true
    })
  ).id;
  typeId = (
    await post(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      asset_roles: everyDefaultAssetRole(),
      base_group_ids: [group.id]
    })
  ).id;
  shirt = (await post(`${base}/entities`, { entity_type_id: typeId, status: 'active' })).id;
  shoe = (await post(`${base}/entities`, { entity_type_id: typeId, status: 'draft' })).id;
  await setName(shirt, 'Shirt');
  target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'File',
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await db.core.close();
});

it('publishes what matches when it is due, and skips it while nothing changes', async () => {
  const made = await create({ recurrence: { type: 'interval', minutes: 5 } });
  expect(made).toMatchObject({ paused: false, latest_run: null, owner: { name: 'admin' } });
  pass(5 * 60_000);
  await settle();
  const [first] = await runsOf(made.id);
  expect(first).toMatchObject({
    status: 'published',
    reason: null,
    matched: 2,
    sent: 1,
    held_back: 1
  });
  const release = await json<Release>(call('GET', `${channel}/releases/${first!.release_id}`));
  expect(release).toMatchObject({ name: 'Daily', records: 1, publication: { state: 'published' } });
  expect((await db.deliveries.listRuns(target.id, 10)).map(one => one.status)).toEqual([
    'succeeded'
  ]);

  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Blue shirt');
  expect(await run(made.id)).toMatchObject({ status: 'published' });
  await json(call('PATCH', `${base}/entities/${shoe}`, { status: 'active' }));
  expect(await run(made.id)).toMatchObject({ status: 'published', sent: 2, held_back: 0 });
  expect((await definitionOf(made.id)).latest_run).toMatchObject({ status: 'published' });

  const told = (await inbox(admin)).map(item => item.title);
  expect(told.filter(title => title === '“Daily” was published on schedule')).toHaveLength(3);
  expect(told).toContain('“Daily” was skipped this time');
  const schedules = await db.jobs.listSchedules();
  expect(schedules.map(one => one.name)).toEqual([`recurring:${made.id}`]);
});

it('publishes unchanged records when asked to, but nothing when nothing matches', async () => {
  const made = await create({ run_unchanged: true });
  expect(await run(made.id)).toMatchObject({ status: 'published' });
  expect(await run(made.id)).toMatchObject({ status: 'published' });
  const archived = bodyOf(
    { run_unchanged: true },
    { selection: { entity_type_id: typeId, filter: { q: 'nothing like this' } } }
  );
  await json(call('PUT', `${recurring}/${made.id}`, archived));
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'no_matches' });
  const drafts = bodyOf({}, { selection: { entity_type_id: typeId, ids: [shoe] } });
  await json(call('PUT', `${recurring}/${made.id}`, drafts));
  expect(await run(made.id)).toMatchObject({
    status: 'skipped',
    reason: 'nothing_eligible',
    matched: 1,
    held_back: 1,
    release_id: null
  });
  const [, , , first] = await runsOf(made.id);
  const criteria = await json<ReleaseCriteria>(
    call('GET', `${channel}/releases/${first!.release_id}/criteria`)
  );
  expect(criteria).toMatchObject({ kind: 'search', filter: {} });
});

it('tries again when a target failed, though nothing changed', async () => {
  const made = await create();
  const first = await run(made.id);
  const release = (await db.releases.getSummary('default', 'web', first.release_id!))!;
  const plan = JSON.parse(release.publication!);
  plan.targets[0].status = 'failed';
  await db.releases.updatePublication('default', release.id, release.publication_revision, {
    data: { ...plan, state: 'partial' },
    due: null
  });
  expect(await run(made.id)).toMatchObject({ status: 'published' });
});

it('makes nothing twice, and waits for what is being delivered', async () => {
  const made = await create();
  await post(`${recurring}/${made.id}/run`);
  // Only the release is made: nothing delivers it yet
  const work = async (runId: string) => {
    await createRecurringJob(db).handler({
      runId,
      payload: { definition_id: made.id },
      signal: new AbortController().signal,
      checkpoint: null,
      commitChunk: async (write: (tx: DatabaseAdapter) => Promise<unknown>) => {
        await db.core.transaction(write);
      }
    } as unknown as Parameters<ReturnType<typeof createRecurringJob>['handler']>[0]);
  };
  const { items } = await db.jobs.listRuns({ limit: 1, offset: 0 });
  await work(items[0]!.id);
  await work(items[0]!.id);
  expect(await runsOf(made.id)).toMatchObject([{ status: 'publishing' }]);
  expect(await db.releases.list('default', 'web', { limit: 10, offset: 0 })).toHaveLength(1);
  // Runs are listed by when they were made
  pass(1_000);
  await setName(shirt, 'Blue shirt');
  await work('another');
  expect((await runsOf(made.id))[0]).toMatchObject({ status: 'skipped', reason: 'in_progress' });
});

it('waits for sign-off, and replaces what waits when something changed', async () => {
  const approver = await requireSignOff();
  const made = await create();
  const first = await run(made.id);
  expect(first).toMatchObject({ status: 'waiting' });
  expect((await inbox(approver)).map(item => [item.kind, item.release_id])).toEqual([
    ['release.approval', first.release_id]
  ]);
  expect((await inbox(admin)).map(item => item.kind)).not.toContain('release.approval');

  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'waiting_unchanged' });
  expect(await inbox(approver)).toHaveLength(1);

  await setName(shirt, 'Blue shirt');
  const newer = await run(made.id);
  expect(newer).toMatchObject({ status: 'waiting' });
  expect((await runsOf(made.id)).map(one => one.status)).toEqual([
    'waiting',
    'skipped',
    'replaced'
  ]);
  const old = await json<Release>(call('GET', `${channel}/releases/${first.release_id}`));
  expect(old).toMatchObject({ status: 'cancelled', publication: { error: 'replaced' } });
  expect(
    (
      await callAs(approver, 'POST', `${channel}/releases/${old.id}/approve`, {
        revision: old.publication!.revision
      })
    ).status
  ).toBe(409);

  const waiting = await json<Release>(call('GET', `${channel}/releases/${newer.release_id}`));
  await json(
    callAs(approver, 'POST', `${channel}/releases/${waiting.id}/approve`, {
      revision: waiting.publication!.revision
    })
  );
  // Approved but not sent yet
  await post(`${recurring}/${made.id}/run`);
  await settle();
  const states = (await runsOf(made.id)).map(one => [one.status, one.reason]);
  expect(states[1]).toEqual(['published', null]);
  expect(states[0]![0]).toBe('skipped');
});

it('withdraws what waits when there is nothing to publish any more', async () => {
  await requireSignOff();
  const made = await create();
  await run(made.id);
  await json(call('PATCH', `${base}/entities/${shirt}`, { status: 'draft' }));
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'nothing_eligible' });
  expect((await runsOf(made.id))[1]).toMatchObject({ status: 'replaced' });
});

it('fails when a condition is about something that has gone', async () => {
  await post(`${base}/catalogs`, { code: 'season', label: 'Season' });
  const conditions = [{ field: 'catalog', op: 'none_of', values: ['season'] }];
  const record_filter = { match: 'all', conditions };
  const made = await create({}, { selection: { entity_type_id: typeId, record_filter } });
  expect((await call('DELETE', `${base}/catalogs/season`)).ok).toBe(true);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'broken_criteria' });
});

it('fails visibly when it cannot start, and keeps what waits', async () => {
  const view = await post(`${base}/saved-views`, {
    entity_type_id: typeId,
    name: 'All',
    visibility: 'private',
    query: {},
    columns: null
  });
  const made = await create({}, { selection: { entity_type_id: typeId, view_id: view.id } });
  expect(made.criteria).toEqual({
    record_filter: { match: 'all', conditions: [] },
    filter: {},
    view: 'All'
  });
  await json(call('DELETE', `${base}/saved-views/${view.id}`));
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'view_unavailable' });

  const other = await create();
  await json(call('PATCH', `${channel}/deliveries/${target.id}`, { enabled: false }));
  expect(await run(other.id)).toMatchObject({ status: 'failed', reason: 'no_targets' });
  await json(call('PATCH', channel, { locale_codes: ['sv'] }));
  expect(await run(other.id)).toMatchObject({ status: 'failed', reason: 'locale_gone' });

  const { items } = await db.jobs.listRuns({ status: 'failed', limit: 10, offset: 0 });
  expect(items.map(item => item.error)).toEqual([
    'The run failed: locale_gone',
    'The run failed: no_targets',
    'The run failed: view_unavailable'
  ]);
  expect((await inbox(admin)).map(item => item.kind)).toEqual([
    'recurring.failed',
    'recurring.failed',
    'recurring.failed'
  ]);
});

it('records a run that was given up when the next one runs', async () => {
  const made = await create();
  await post(`${recurring}/${made.id}/run`);
  const { items } = await db.jobs.listRuns({ limit: 1, offset: 0 });
  const now = new Date();
  await db.core.transaction(async tx => {
    await tx.jobs.claimRun({
      jobTypes: ['recurring.run'],
      workerId: 'gone',
      leaseToken: 'gone',
      now,
      leaseExpiresAt: now
    });
    await tx.jobs.releaseExpiredRun(items[0]!.id, now, null, 'Worker lease expired');
  });
  pass(1_000);
  await run(made.id);
  expect((await runsOf(made.id)).map(one => [one.status, one.reason])).toEqual([
    ['published', null],
    ['failed', 'error']
  ]);
});

it('pauses when its owner loses access, until someone else takes it over', async () => {
  const owner = await addUser('owner', PUBLISHER);
  const made = await json<RecurringDefinition>(callAs(owner.cookie, 'POST', recurring, bodyOf()));
  expect(made.owner.name).toBe('owner');
  await db.core.transaction(tx => tx.workspaces.setMemberRoles('default', 'owner', [], new Date()));
  const workspaceAdmin = await addUser('boss', [...PUBLISHER, 'members.manage']);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'owner_access' });
  expect(await definitionOf(made.id)).toMatchObject({
    paused: true,
    pause_reason: 'owner_access',
    next_run_at: null
  });
  expect((await inbox(workspaceAdmin.cookie)).map(item => item.title)).toEqual([
    'The recurring “Daily” was paused'
  ]);
  const resumed = await json<RecurringDefinition>(
    callAs(workspaceAdmin.cookie, 'POST', `${recurring}/${made.id}/resume`)
  );
  expect(resumed).toMatchObject({ paused: false, pause_reason: null, owner: { name: 'boss' } });
  expect(await run(made.id)).toMatchObject({ status: 'published' });
});

it('is paused and resumed by hand, keeping its owner, and shows what the Jobs page did', async () => {
  const made = await create();
  const other = await addUser('other', PUBLISHER);
  const act = (what: string) =>
    json<RecurringDefinition>(callAs(other.cookie, 'POST', `${recurring}/${made.id}/${what}`));
  expect(await act('pause')).toMatchObject({ paused: true, pause_reason: null });
  expect(await act('resume')).toMatchObject({ paused: false, owner: { name: 'admin' } });
  const schedule = (await db.jobs.getScheduleByName(`recurring:${made.id}`))!;
  await json(call('PATCH', `/jobs/schedules/${schedule.id}`, { enabled: false }));
  expect(await definitionOf(made.id)).toMatchObject({ paused: true });
  const edited = await json<RecurringDefinition>(
    callAs(other.cookie, 'PUT', `${recurring}/${made.id}`, bodyOf({}, { name: 'Nightly' }))
  );
  expect(edited).toMatchObject({
    paused: true,
    owner: { name: 'other' },
    subject: { name: 'Nightly' }
  });
});

it('is refused to those who may not publish, and to tokens', async () => {
  const viewer = await addUser('viewer', ['workspace.view', 'data.view']);
  expect((await callAs(viewer.cookie, 'POST', recurring, bodyOf())).status).toBe(403);
  expect((await callAs(viewer.cookie, 'GET', recurring)).status).toBe(403);
  const made = await create();
  for (const what of ['pause', 'resume', 'run']) {
    expect((await callAs(viewer.cookie, 'POST', `${recurring}/${made.id}/${what}`)).status).toBe(
      403
    );
  }
  const { token } = await post<{ token: string }>('/auth/tokens', {
    workspace: 'default',
    name: 'CI',
    capabilities: PUBLISHER
  });
  const response = await app.request(`/api${recurring}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(bodyOf())
  });
  expect(response.status).toBe(403);
  expect((await call('POST', recurring, bodyOf({}, { locale: 'sv' }))).status).toBe(400);
  expect((await call('POST', recurring, bodyOf({}, { targets: ['none'] }))).status).toBe(404);
  await post('/workspaces', { id: 'shop', name: 'Shop' });
  expect((await call('POST', `/workspaces/shop/recurring/${made.id}/run`)).status).toBe(404);
});

it('takes its schedule with it when it or its channel is deleted', async () => {
  const made = await create();
  await run(made.id);
  await json(call('DELETE', `${recurring}/${made.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
  expect(await db.releases.list('default', 'web', { limit: 10, offset: 0 })).toHaveLength(1);
  await post(`${base}/channels`, { code: 'print', label: 'Print', locale_codes: ['en'] });
  const print = await post<DeliveryTarget>(`${base}/channels/print/deliveries`, {
    name: 'File',
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  await create({}, { channel: 'print', targets: [print.id] });
  expect(await db.jobs.listSchedules()).toHaveLength(1);
  await json(call('DELETE', `${base}/channels/print`));
  expect(await db.jobs.listSchedules()).toEqual([]);
});

it('makes versions of a workspace publication, applied when that is automatic', async () => {
  await post('/workspaces', { id: 'shop', name: 'Shop' });
  const publication = await post<WorkspacePublication>(`${base}/publications`, {
    target_workspace: 'shop',
    name: 'Franchise',
    selections: [{ entity_type_id: typeId, filter: {} }]
  });
  const subject = { kind: 'publication', publication_id: publication.id };
  const recurrence = { type: 'weekdays', weekdaysUtc: [1, 3], timeUtc: '04:00' };
  const made = await post<RecurringDefinition>(recurring, { subject, recurrence });
  expect(made).toMatchObject({ subject, recurrence });
  expect((await call('POST', recurring, { subject, recurrence })).status).toBe(409);
  await post(`/workspaces/shop/subscriptions/${publication.id}/accept`, { auto_apply: true });

  expect(await run(made.id)).toMatchObject({ status: 'published', version: 1, sent: 1 });
  const versions = `${base}/publications/${publication.id}/versions`;
  expect(await json<PublicationVersion[]>(call('GET', versions))).toMatchObject([
    { number: 1, status: 'ready', apply: { status: 'done' } }
  ]);
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Blue shirt');
  await post(versions);
  await settle();
  // Published by hand meanwhile
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Red shirt');
  expect(await run(made.id)).toMatchObject({ status: 'published', version: 3 });

  await post(`/workspaces/shop/subscriptions/${publication.id}/disconnect`);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'not_connected' });
  await json(call('DELETE', `${base}/publications/${publication.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
});

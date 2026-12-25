import { randomUUID } from 'node:crypto';
import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import type {
  ChangeDecisionResult,
  ChangeRequest
} from '@hyllahq/api-types/changeRequestsContract';
import type { HistoryVersion } from '@hyllahq/api-types/historyContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { allowIdentifiers } from '../../db/contract-tests/identifierTypes';
import { createAdminUser } from '../auth/createAdminUser';
import { createRequest } from './changeRequestService';
import { everyDefaultAssetRole } from '../assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let group: string;
let model: string;
let sku: string;
let nameId: string;
let approverRole: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

let editor: string;
let editorId: string;
let approver: string;
let approverId: string;
let otherEditor: string;

const createUser = async (username: string, roles: string[]) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', user.id, roles, now);
  return user.id;
};

type Request = {
  id: string;
  status: string;
  decision_comment: string | null;
  items: { stale: boolean; current_value: unknown; base_value: unknown }[];
};

const propose = (value: unknown, body: Record<string, unknown> = {}, cookie = editor) =>
  call(
    'POST',
    `${base}/change-requests`,
    {
      entity_id: model,
      title: 'New SKU',
      items: [{ attribute_id: sku, locale: '*', channel: '*', value }],
      ...body
    },
    cookie
  );

const proposed = async (value: unknown, body: Record<string, unknown> = {}, cookie = editor) => {
  const response = await propose(value, body, cookie);
  expect(response.status).toBe(201);
  return (await response.json()) as Request;
};

const act = (id: string, action: string, body: unknown = {}, cookie = editor) =>
  call('POST', `${base}/change-requests/${id}/${action}`, body, cookie);

const issueApprovalToken = async () => {
  const response = await call(
    'POST',
    '/auth/tokens',
    {
      name: 'Approval integration',
      workspace: 'default',
      capabilities: ['workspace.view', 'data.view', 'data.approve']
    },
    approver
  );
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; token: string };
};

const approveWithToken = (requestId: string, token: string) =>
  app.request(`/api${base}/change-requests/${requestId}/approve`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}'
  });

const recordHistory = async () => {
  const response = await call('GET', `${base}/entities/${model}/history`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { items: HistoryVersion[] }).items;
};

const recordAudit = async () => {
  const response = await call('GET', `${base}/audit?kind=value&entity_id=${model}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { items: AuditEntry[] }).items;
};

const live = async () => {
  const body = (await (
    await call('GET', `${base}/entities/${model}/values/${sku}/*/*/*`)
  ).json()) as {
    value?: unknown;
  };
  return body.value ?? null;
};

const inbox = async (cookie: string) =>
  (
    (await (await call('GET', `${base}/notifications`, undefined, cookie)).json()) as {
      items: { kind: string; change_request_id: string | null; title: string }[];
    }
  ).items;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'en',
    fallback_code: null,
    enabled: true,
    created_at: now
  });

  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    asset_roles: everyDefaultAssetRole(),
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await allowIdentifiers(db, typeId, 'erp', 'gtin');
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  model = randomUUID();
  await db.entities.createEntity({
    id: model,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (
        await call('POST', `${base}/attributes`, {
          group_ids: [group],
          ...body
        })
      ).json()) as { id: string }
    ).id;
  nameId = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true
  });
  sku = await attribute({
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {}
  });

  const role = (await (
    await call('POST', `${base}/roles`, {
      label: 'Approver',
      capabilities: ['workspace.view', 'data.view', 'data.approve']
    })
  ).json()) as { id: string };
  approverRole = role.id;
  editorId = await createUser('editor', ['editor']);
  approverId = await createUser('approver', [role.id]);
  await createUser('other', ['editor']);
  editor = await login('editor');
  approver = await login('approver');
  otherEditor = await login('other');
});

afterEach(() => db.core.close());

describe('change requests', () => {
  it('holds a draft back from the record and from other people until it is approved', async () => {
    const draft = await proposed('N-1');
    expect(draft.status).toBe('draft');
    expect(await live()).toBeNull();
    expect(
      (await call('GET', `${base}/change-requests/${draft.id}`, undefined, otherEditor)).status
    ).toBe(404);
    expect((await inbox(approver)).length).toBe(0);

    const submitted = (await (await act(draft.id, 'submit')).json()) as Request;
    expect(submitted.status).toBe('pending');
    expect((await inbox(approver)).map(note => note.kind)).toEqual(['change.submitted']);
    expect(
      (await call('GET', `${base}/change-requests/${draft.id}`, undefined, otherEditor)).status
    ).toBe(200);
    expect(await live()).toBeNull();

    const approved = await act(draft.id, 'approve', { comment: 'Looks right' }, approver);
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({
      status: 'approved',
      author: { id: editorId },
      decided_by: { id: approverId },
      decision_token: null
    });
    expect(await live()).toBe('N-1');
    expect((await inbox(editor)).map(note => note.kind)).toEqual(['change.approved']);

    const history = await recordHistory();
    expect(history).toHaveLength(1);
    const attribution = { actor: approverId, source: 'ui', token: null };
    expect(history[0]).toMatchObject(attribution);
    expect(history[0]!.message).toContain('Approved by approver');
    expect(await recordAudit()).toMatchObject([attribution]);
  });

  it('attributes a token approval to the approver and token while keeping the value author', async () => {
    const request = await proposed('N-1', { submit: true });
    const { id, token } = await issueApprovalToken();

    const response = await approveWithToken(request.id, token);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'approved',
      author: { id: editorId },
      decided_by: { id: approverId },
      decision_token: id
    });

    const attribution = { actor: approverId, source: 'api-token', token: id };
    expect(await recordHistory()).toMatchObject([attribution]);
    expect(await recordAudit()).toMatchObject([attribution]);
    const value = await call('GET', `${base}/entities/${model}/values/${sku}/*/*/*`);
    expect(await value.json()).toMatchObject({
      value: 'N-1',
      provenance: { actor: { id: editorId }, source: 'ui', token: null }
    });
  });

  it('records the approval token on a decision that leaves the record unchanged', async () => {
    const request = await proposed(null, { submit: true });
    const { id, token } = await issueApprovalToken();

    expect((await approveWithToken(request.id, token)).status).toBe(200);
    const saved = await call('GET', `${base}/change-requests/${request.id}`);
    const decision = (await saved.json()) as ChangeRequest;
    expect(decision).toMatchObject({
      status: 'approved',
      author: { id: editorId },
      decided_by: { id: approverId },
      decision_token: id
    });
    expect(await recordHistory()).toEqual([]);
    expect(await recordAudit()).toEqual([]);
  });

  it('lets only an approver decide, and only on pending requests', async () => {
    const request = await proposed('N-1', { submit: true });
    expect((await act(request.id, 'approve', {}, editor)).status).toBe(403);
    expect((await act(request.id, 'reject', { comment: 'no' }, editor)).status).toBe(403);
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(200);
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(409);
    expect((await act(request.id, 'withdraw')).status).toBe(409);
  });

  it('rejects with a comment the author is told, and reopens as a draft', async () => {
    const request = await proposed('N-1', { submit: true });
    expect((await act(request.id, 'reject', {}, approver)).status).toBe(400);
    expect((await act(request.id, 'reject', { comment: '  ' }, approver)).status).toBe(400);
    const rejected = await act(request.id, 'reject', { comment: 'Wrong format' }, approver);
    expect(((await rejected.json()) as Request).decision_comment).toBe('Wrong format');
    expect(await live()).toBeNull();
    expect((await inbox(editor)).map(note => note.kind)).toEqual(['change.rejected']);

    expect((await act(request.id, 'reopen', {}, otherEditor)).status).toBe(403);
    const reopened = (await (await act(request.id, 'reopen')).json()) as Request;
    expect(reopened).toMatchObject({ status: 'draft', decision_comment: null });
  });

  it('refuses a stale request unless the approver overwrites', async () => {
    await call('PUT', `${base}/entities/${model}/values/${sku}/*/*/*`, { value: 'old' });
    const request = await proposed('N-1', { submit: true });
    await call('PUT', `${base}/entities/${model}/values/${sku}/*/*/*`, { value: 'changed' });

    const shown = (await (
      await call('GET', `${base}/change-requests/${request.id}`, undefined, approver)
    ).json()) as Request;
    expect(shown.items[0]).toMatchObject({
      stale: true,
      base_value: 'old',
      current_value: 'changed'
    });
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(409);
    expect(await live()).toBe('changed');
    expect((await act(request.id, 'approve', { overwrite_stale: true }, approver)).status).toBe(
      200
    );
    expect(await live()).toBe('N-1');
  });

  it('removes a value set by hand when the proposed value is null', async () => {
    await call('PUT', `${base}/entities/${model}/values/${sku}/*/*/*`, { value: 'old' });
    const request = await proposed(null, { submit: true });
    await act(request.id, 'approve', {}, approver);
    expect(await live()).toBeNull();
  });

  it('checks values when they are proposed', async () => {
    const unknown = await propose('x', {
      items: [{ attribute_id: randomUUID(), locale: '*', channel: '*', value: 'x' }]
    });
    expect(unknown.status).toBe(400);
    const twice = await propose('x', {
      items: [
        { attribute_id: sku, locale: '*', channel: '*', value: 'a' },
        { attribute_id: sku, locale: '*', channel: '*', value: 'b' }
      ]
    });
    expect(twice.status).toBe(400);
    // Someone who cannot edit cannot propose
    expect((await propose('x', {}, approver)).status).toBe(403);
  });

  it('edits and withdraws drafts, for the author only', async () => {
    const draft = await proposed('N-1');
    const edit = (cookie: string) =>
      call(
        'PATCH',
        `${base}/change-requests/${draft.id}`,
        {
          title: 'Renamed',
          items: [{ attribute_id: sku, locale: '*', channel: '*', value: 'N-2' }]
        },
        cookie
      );
    expect((await edit(otherEditor)).status).toBe(404);
    expect((await edit(editor)).status).toBe(200);
    expect((await act(draft.id, 'submit')).status).toBe(200);
    expect((await edit(editor)).status).toBe(409);
    expect((await act(draft.id, 'withdraw')).status).toBe(200);
    await act(draft.id, 'reopen');
    await act(draft.id, 'submit');
    await act(draft.id, 'approve', {}, approver);
    expect(await live()).toBe('N-2');
  });

  it('lists what waits for the approver and counts it', async () => {
    await proposed('N-1');
    const pending = await proposed('N-2', { submit: true });
    const awaiting = (await (
      await call('GET', `${base}/change-requests?awaiting_me=true`, undefined, approver)
    ).json()) as { items: Request[]; total: number };
    expect(awaiting.items.map(item => item.id)).toEqual([pending.id]);
    expect(awaiting.items[0]!.items).toBeUndefined();
    expect(
      await (await call('GET', `${base}/change-requests/count`, undefined, approver)).json()
    ).toEqual({ awaiting_me: 1, drafts: 0 });
    expect(
      await (await call('GET', `${base}/change-requests/count`, undefined, editor)).json()
    ).toEqual({ awaiting_me: 0, drafts: 1 });
    // The editor sees their own draft in the list; others do not
    const mine = (await (
      await call('GET', `${base}/change-requests?mine=true`, undefined, editor)
    ).json()) as { total: number };
    expect(mine.total).toBe(2);
    const others = (await (
      await call('GET', `${base}/change-requests`, undefined, otherEditor)
    ).json()) as { total: number };
    expect(others.total).toBe(1);
    expect(approverId).not.toBe(editorId);
  });
});

describe('deciding several change requests', () => {
  const decide = (body: Record<string, unknown>, cookie = approver) =>
    call('POST', `${base}/change-requests/decisions`, body, cookie);

  const decided = async (ids: string[], body: Record<string, unknown> = {}) => {
    const response = await decide({ ids, decision: 'approve', ...body });
    expect(response.status).toBe(200);
    return ((await response.json()) as { results: ChangeDecisionResult[] }).results;
  };

  const statusOf = async (id: string) =>
    (await db.changeRequests.getRequest('default', id))?.status;

  const proposedName = (value: string, locale = 'en') =>
    proposed(value, {
      items: [{ attribute_id: nameId, locale, channel: '*', value }],
      submit: true
    });

  it('approves what it can and reports the rest with the reason', async () => {
    const stale = await proposed('N-1', { submit: true });
    await call('PUT', `${base}/entities/${model}/values/${sku}/*/*/*`, { value: 'changed' });
    const done = await proposedName('Boot');
    await act(done.id, 'reject', { comment: 'no' }, approver);
    const good = await proposedName('Shoe');

    expect(await decided([stale.id, done.id, 'missing', good.id, good.id])).toMatchObject([
      { id: stale.id, status: 'failed', reason: 'values_changed' },
      { id: done.id, status: 'failed', reason: 'already_decided' },
      { id: 'missing', status: 'failed', reason: 'not_found' },
      { id: good.id, status: 'approved', reason: null, error: null }
    ]);
    expect(await live()).toBe('changed');
    expect(await statusOf(stale.id)).toBe('pending');
    expect(await statusOf(done.id)).toBe('rejected');
    expect(await statusOf(good.id)).toBe('approved');
  });

  it('applies the first of two requests for the same value', async () => {
    const first = await proposed('N-1', { submit: true });
    const second = await proposed('N-2', { submit: true });
    expect(await decided([first.id, second.id])).toMatchObject([
      { status: 'approved' },
      { status: 'failed', reason: 'values_changed' }
    ]);
    expect(await live()).toBe('N-1');
  });

  it('holds the approver to their grants for each request', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv',
      label: 'sv',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    const swedish = await proposedName('Sko', 'sv');
    const english = await proposedName('Shoe');
    await db.workspaces.setMemberGrants(
      'default',
      approverId,
      [{ role_id: approverRole, catalogs: [], locales: ['en'], attribute_groups: [] }],
      now
    );
    for (const [decision, status] of [
      ['reject', 'rejected'],
      ['approve', 'failed']
    ] as const) {
      expect(await decided([swedish.id, english.id], { decision, comment: 'no' })).toMatchObject([
        { status: 'failed', reason: 'not_allowed' },
        { status }
      ]);
    }
    expect(await statusOf(swedish.id)).toBe('pending');
    expect((await decide({ ids: [swedish.id], decision: 'approve' }, editor)).status).toBe(403);
  });

  it('rejects with a comment that every author is told', async () => {
    const mine = await proposed('N-1', { submit: true });
    const other = await proposed('N-2', { submit: true }, otherEditor);
    const ids = [mine.id, other.id];
    expect((await decide({ ids, decision: 'reject' })).status).toBe(400);
    expect((await decide({ ids, decision: 'reject', comment: ' ' })).status).toBe(400);
    expect(await decided(ids, { decision: 'reject', comment: 'Wrong format' })).toMatchObject([
      { status: 'rejected' },
      { status: 'rejected' }
    ]);
    expect((await db.changeRequests.getRequest('default', mine.id))?.decision_comment).toBe(
      'Wrong format'
    );
    for (const author of [editor, otherEditor]) {
      expect((await inbox(author)).map(note => note.kind)).toEqual(['change.rejected']);
    }
  });

  it('takes between 1 and 100 requests', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `r${index}`);
    expect((await decide({ ids, decision: 'approve' })).status).toBe(400);
    expect((await decide({ ids: [], decision: 'approve' })).status).toBe(400);
  });
});

describe('proposed values of an import', () => {
  const imported = async (value: string, attribute = sku) =>
    db.core.transaction(tx =>
      createRequest(
        tx,
        {
          workspaceId: 'default',
          userId: editorId,
          token: null,
          access: { isAdmin: false, grants: [{ capabilities: ['data.view', 'data.edit'] }] }
        },
        {
          entity_id: model,
          title: 'Import of erp.csv',
          submit: false,
          items: [
            {
              attribute_id: attribute,
              locale: '*',
              catalog: '*',
              channel: '*',
              value,
              source: 'import:erp',
              raw_ref: 'erp.csv, row 2'
            }
          ]
        }
      )
    );
  const sources = async () =>
    (await db.values.listCandidates('default', [model]))
      .filter(({ attribute_id }) => attribute_id === sku)
      .map(({ source, value }) => [source, value]);

  it('do not get a source from the client', async () => {
    const { id } = await proposed('A-1', {
      items: [{ attribute_id: sku, locale: '*', channel: '*', value: 'A-1', source: 'import:erp' }]
    });
    expect((await db.changeRequests.listItems(id)).map(({ source }) => source)).toEqual(['ui']);
  });

  it('keep their source in a draft until they are edited', async () => {
    const {
      request: { id }
    } = await imported('A-1');
    const update = (value: string) =>
      call(
        'PATCH',
        `${base}/change-requests/${id}`,
        { items: [{ attribute_id: sku, locale: '*', channel: '*', value }] },
        editor
      );
    const stored = async () =>
      (await db.changeRequests.listItems(id)).map(({ source, raw_ref }) => [source, raw_ref]);
    expect((await update('A-1')).status).toBe(200);
    expect(await stored()).toEqual([['import:erp', 'erp.csv, row 2']]);
    expect((await update('A-2')).status).toBe(200);
    expect(await stored()).toEqual([['ui', null]]);
  });

  it('are stale only when the source itself wrote since, and leave a value set by hand', async () => {
    const {
      request: { id }
    } = await imported('A-1');
    await call('PUT', `${base}/entities/${model}/values/${sku}/*/*/*`, { value: 'By hand' });
    await act(id, 'submit');
    const response = await act(id, 'approve', {}, approver);
    expect(response.status).toBe(200);
    expect((await sources()).sort()).toEqual([
      ['import:erp', 'A-1'],
      ['ui', 'By hand']
    ]);
    expect(await live()).toBe('By hand');
  });
});

describe('changing a request after access has narrowed', () => {
  type Send = (method: string, path: string, body?: unknown) => ReturnType<typeof call>;

  const narrowGrant = async (scope: { locales?: string[]; attribute_groups?: string[] }) =>
    db.workspaces.setMemberGrants(
      'default',
      editorId,
      [{ role_id: 'editor', catalogs: [], locales: [], attribute_groups: [], ...scope }],
      new Date()
    );

  /** Ways for the author to be left with edit access to values in `en` only. */
  const callers: [string, () => Promise<Send>][] = [
    [
      'a session',
      async () => {
        await narrowGrant({ locales: ['en'] });
        return (method, path, body) => call(method, path, body, editor);
      }
    ],
    [
      'an API token',
      async () => {
        const response = await call(
          'POST',
          '/auth/tokens',
          {
            name: 'Translator',
            workspace: 'default',
            capabilities: ['workspace.view', 'data.view', 'data.edit'],
            locales: ['en']
          },
          editor
        );
        expect(response.status).toBe(201);
        const { token } = (await response.json()) as { token: string };
        return async (method, path, body) =>
          app.request(`/api${path}`, {
            method,
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: body === undefined ? undefined : JSON.stringify(body)
          });
      }
    ]
  ];

  const nameItem = async () => {
    const attributes = await db.attributes.listAttributes('default', true);
    const name = attributes.find(attribute => attribute.code === 'name')!;
    return { attribute_id: name.id, locale: 'en', channel: '*', value: 'Chair' };
  };

  const stored = async (id: string) => ({
    request: await db.changeRequests.getRequest('default', id),
    items: await db.changeRequests.listItems(id)
  });

  const expectRefused = async (
    send: Send,
    id: string,
    method: string,
    action: string,
    body: unknown
  ) => {
    const before = await stored(id);
    const response = await send(method, `${base}/change-requests/${id}${action}`, body);
    expect(response.status).toBe(403);
    expect(await stored(id)).toEqual(before);
  };

  describe.each(callers)('for %s', (_, narrow) => {
    it('refuses to replace or retitle items out of reach', async () => {
      const draft = await proposed('N-1');
      const send = await narrow();
      await expectRefused(send, draft.id, 'PATCH', '', { items: [await nameItem()] });
      await expectRefused(send, draft.id, 'PATCH', '', { title: 'Renamed' });
    });

    it('refuses replacements out of reach of items within it', async () => {
      const draft = await proposed('N-1', { items: [await nameItem()] });
      const send = await narrow();
      await expectRefused(send, draft.id, 'PATCH', '', {
        items: [{ attribute_id: sku, locale: '*', channel: '*', value: 'N-2' }]
      });
    });

    it('refuses to withdraw a draft or a pending request', async () => {
      const draft = await proposed('N-1');
      const pending = await proposed('N-2', { submit: true });
      const send = await narrow();
      await expectRefused(send, draft.id, 'POST', '/withdraw', {});
      await expectRefused(send, pending.id, 'POST', '/withdraw', {});
    });

    it('refuses to reopen a withdrawn or rejected request', async () => {
      const withdrawn = await proposed('N-1');
      expect((await act(withdrawn.id, 'withdraw')).status).toBe(200);
      const rejected = await proposed('N-2', { submit: true });
      expect((await act(rejected.id, 'reject', { comment: 'no' }, approver)).status).toBe(200);
      const send = await narrow();
      await expectRefused(send, withdrawn.id, 'POST', '/reopen', {});
      await expectRefused(send, rejected.id, 'POST', '/reopen', {});
    });

    it('allows changes to items within reach', async () => {
      const draft = await proposed('N-1', { items: [await nameItem()] });
      const send = await narrow();
      const path = `${base}/change-requests/${draft.id}`;
      expect((await send('PATCH', path, { title: 'Renamed' })).status).toBe(200);
      expect((await send('POST', `${path}/withdraw`, {})).status).toBe(200);
      expect((await send('POST', `${path}/reopen`, {})).status).toBe(200);
    });
  });

  it('holds the author to their attribute groups', async () => {
    const copy = randomUUID();
    await db.attributes.createGroup({
      id: copy,
      workspace_id: 'default',
      code: 'copy',
      label: 'Copy',
      scope_kind: 'global',
      scope_id: null,
      sort_order: 1,
      sources: null,
      created_at: now,
      updated_at: now
    });
    const draft = await proposed('N-1');
    await narrowGrant({ attribute_groups: [copy] });
    const send: Send = (method, path, body) => call(method, path, body, editor);
    await expectRefused(send, draft.id, 'PATCH', '', { title: 'Renamed' });
    await expectRefused(send, draft.id, 'POST', '/withdraw', {});
  });
});

describe('record titles in change requests', () => {
  let techGroup: string;
  let techCode: string;

  beforeEach(async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv',
      label: 'sv',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    techGroup = randomUUID();
    await db.attributes.createGroup({
      id: techGroup,
      workspace_id: 'default',
      code: 'tech',
      label: 'Tech',
      scope_kind: 'global',
      scope_id: null,
      sort_order: 1,
      sources: null,
      created_at: now,
      updated_at: now
    });
    const entity = (await db.entities.getEntity('default', model))!;
    await db.entities.setEntityTypeGroups('default', entity.entity_type_id, [group, techGroup]);
    // Sorts after the other text attributes, so it is the title only when they are unreadable
    const response = await call('POST', `${base}/attributes`, {
      code: 'zz_code',
      label: 'Code',
      type: 'text',
      config: {},
      group_ids: [techGroup]
    });
    techCode = ((await response.json()) as { id: string }).id;
  });

  type Limit = { locales?: string[]; attribute_groups?: string[] };

  const limit = (userId: string, role: string, limits: Limit[]) =>
    db.workspaces.setMemberGrants(
      'default',
      userId,
      limits.map(({ locales = [], attribute_groups = [] }) => ({
        role_id: role,
        catalogs: [],
        locales,
        attribute_groups
      })),
      now
    );

  const limitedUser = async (username: string, role: string, limits: Limit[]) => {
    await limit(await createUser(username, []), role, limits);
    return login(username);
  };

  const setValue = async (attributeId: string, locale: string, value: string) => {
    const response = await call(
      'PUT',
      `${base}/entities/${model}/values/${attributeId}/${locale}/*/*`,
      { value }
    );
    expect(response.status).toBe(200);
  };

  /** The record title of the request, as its details and the list show it to the reader. */
  const titles = async (id: string, cookie: string) => {
    type Shown = { id: string; entity: { title: string } };
    const detail = (await (
      await call('GET', `${base}/change-requests/${id}`, undefined, cookie)
    ).json()) as Shown;
    const list = (await (
      await call('GET', `${base}/change-requests`, undefined, cookie)
    ).json()) as { items: Shown[] };
    return [detail.entity.title, list.items.find(item => item.id === id)!.entity.title];
  };

  it('picks the title from a locale the reader can see, else shows the id', async () => {
    await setValue(nameId, 'sv', 'Hidden name');
    const request = await proposed('N-1', { submit: true });
    const reader = await limitedUser('reader', 'viewer', [{ locales: ['en'] }]);

    expect(await titles(request.id, reader)).toEqual([model, model]);
    await setValue(sku, '*', 'SKU-1');
    expect(await titles(request.id, reader)).toEqual(['SKU-1', 'SKU-1']);
    expect(await titles(request.id, admin)).toEqual(['Hidden name', 'Hidden name']);
  });

  it('picks the title from an attribute group the reader can see, else shows the id', async () => {
    await setValue(nameId, 'en', 'Hidden name');
    const request = await proposed('N-1', { submit: true });
    const reader = await limitedUser('reader', 'viewer', [{ attribute_groups: [techGroup] }]);

    expect(await titles(request.id, reader)).toEqual([model, model]);
    await setValue(techCode, '*', 'T-1');
    expect(await titles(request.id, reader)).toEqual(['T-1', 'T-1']);
  });

  it('does not combine the locales of one grant with the groups of another', async () => {
    await setValue(nameId, 'sv', 'Hidden name');
    const request = await proposed('N-1', { submit: true });
    const reader = await limitedUser('reader', 'viewer', [
      { locales: ['en'] },
      { attribute_groups: [techGroup] }
    ]);

    expect(await titles(request.id, reader)).toEqual([model, model]);
  });

  it('names the record in a notification as its approver may', async () => {
    await setValue(nameId, 'sv', 'Hidden name');
    const limited = await limitedUser('limited', approverRole, [{ locales: ['en'] }]);
    await proposed('N-1', {
      submit: true,
      items: [{ attribute_id: nameId, locale: 'en', channel: '*', value: 'Name' }]
    });

    expect((await inbox(limited)).map(note => note.title)).toEqual([
      `editor proposed changes to ${model}`
    ]);
  });

  it('names the record in a notification as its author may', async () => {
    await setValue(nameId, 'en', 'Hidden name');
    const request = await proposed('T-1', {
      submit: true,
      items: [{ attribute_id: techCode, locale: '*', channel: '*', value: 'T-1' }]
    });
    // Limited after proposing: what counts is what the author can read when told
    await limit(editorId, 'editor', [{ attribute_groups: [techGroup] }]);
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(200);

    expect((await inbox(editor)).map(note => note.title)).toEqual([
      'approver approved your changes to T-1'
    ]);
  });
});

describe('structural change requests', () => {
  const category = async (label: string) => {
    const tree = 'proposal_categories';
    if (!(await db.categories.getTree('default', tree))) {
      expect(
        (await call('POST', `${base}/category-trees`, { code: tree, label: tree, kind: 'channel' }))
          .status
      ).toBe(201);
    }
    const response = await call('POST', `${base}/category-trees/${tree}/categories`, {
      code: label,
      label
    });
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    return id;
  };
  const otherRecord = async () => {
    const entity = (await db.entities.getEntity('default', model))!;
    const id = randomUUID();
    await db.entities.createEntity({ ...entity, id });
    return id;
  };
  const image = async (name: string) => {
    const id = randomUUID();
    await db.assets.createAsset({
      id,
      workspace_id: 'default',
      kind: 'image',
      name,
      content_type: 'image/jpeg',
      size: 1000,
      sha256: 'a'.repeat(64),
      file_key: randomUUID(),
      width: null,
      height: null,
      duration_ms: null,
      has_thumbnail: false,
      tags: [],
      source: 'uploaded',
      licence: 'unknown',
      licence_holder: null,
      licence_note: null,
      expires_at: null,
      phash: null,
      duplicate_of: null,
      duplicate_kind: null,
      duplicate_dismissed: false,
      created_by: null,
      updated_by: null,
      created_at: now,
      updated_at: now
    });
    return id;
  };

  it('previews and approves mixed changes together, including automatic asset demotion', async () => {
    const categoryId = await category('outdoor');
    const target = await otherRecord();
    expect(
      (
        await call('POST', `${base}/relation-types`, {
          code: 'accessory',
          label: 'Accessory',
          unique_endpoint_pair: true
        })
      ).status
    ).toBe(201);
    const oldAsset = await image('old.jpg');
    const newAsset = await image('new.jpg');
    const old = await call('POST', `${base}/entities/${model}/assets`, {
      asset_id: oldAsset,
      role: 'main'
    });
    expect(old.status).toBe(201);
    const link_id = randomUUID();
    const relation_id = randomUUID();
    const structural_changes = [
      { kind: 'category.add', entity_id: model, category_id: categoryId },
      {
        kind: 'relation.create',
        entity_id: model,
        source_id: model,
        target_id: target,
        relation_id,
        type_code: 'accessory',
        data: {},
        sort_order: 0
      },
      { kind: 'asset.link', entity_id: model, link_id, asset_id: newAsset, role: 'main' },
      { kind: 'asset.alt', entity_id: model, link_id, locale: 'en', text: 'New image' }
    ];
    const preview = await call(
      'POST',
      `${base}/entities/${model}/edit-preview`,
      { structural_changes },
      editor
    );
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      assets: expect.arrayContaining([
        expect.objectContaining({ id: link_id, role: 'main', alt: { en: 'New image' } }),
        expect.objectContaining({ role: 'gallery' })
      ])
    });
    const request = await proposed('NEW', { structural_changes });
    expect(await db.categories.listForEntity('default', model)).toEqual([]);
    expect(await db.relations.getRelation('default', relation_id)).toBeNull();
    expect(await db.assetLinks.getLink('default', link_id)).toBeNull();
    expect(await live()).not.toBe('NEW');
    expect((await act(request.id, 'submit')).status).toBe(200);
    expect(
      await db.changeRequests.countPending('default', [target], { catalog: '', channel: '' }, [
        '',
        'en'
      ])
    ).toBe(1);
    expect((await act(request.id, 'approve', {}, editor)).status).toBe(403);
    const before = (await recordHistory()).length;
    const approved = await act(request.id, 'approve', {}, approver);
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as ChangeRequest).structural?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'category' }),
        expect.objectContaining({ kind: 'asset_alt' })
      ])
    );
    expect(await live()).toBe('NEW');
    expect(await db.assetLinks.getLink('default', link_id)).toMatchObject({
      asset_id: newAsset,
      role_code: 'main',
      created_by: editorId
    });
    expect(await db.categories.listForEntity('default', model)).toMatchObject([{ id: categoryId }]);
    expect(await db.relations.getRelation('default', relation_id)).toMatchObject({
      target_entity_id: target
    });
    expect((await recordHistory()).length).toBe(before + 1);
  });

  it('proposes pinning a record in a smart category', async () => {
    await category('manual');
    const { entity_type_id } = (await db.entities.getEntity('default', model))!;
    const created = await call('POST', `${base}/category-trees/proposal_categories/categories`, {
      code: 'archived',
      label: 'archived',
      rule: { entity_type_id, status: 'archived' }
    });
    const { id: category_id } = (await created.json()) as { id: string };
    const structural_changes = [{ kind: 'category.add', entity_id: model, category_id }];
    const preview = await call(
      'POST',
      `${base}/entities/${model}/edit-preview`,
      { structural_changes },
      editor
    );
    expect(await preview.json()).toMatchObject({
      categories: [{ id: category_id, reason: 'pinned' }],
      excluded_categories: []
    });
    const request = await proposed('NEW', { structural_changes });
    expect(await db.categories.getOverride('default', category_id, model)).toBeNull();
    expect((await act(request.id, 'submit')).status).toBe(200);
    const approved = await act(request.id, 'approve', {}, approver);
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as ChangeRequest).structural?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'category_override',
          label: 'proposal_categories › archived',
          after: expect.objectContaining({ override: 'pin' })
        })
      ])
    );
    expect(await db.categories.getOverride('default', category_id, model)).toMatchObject({
      kind: 'pin',
      created_by: editorId
    });
  });

  it('proposes, reviews and approves catalog membership and identifiers', async () => {
    expect(
      (await call('POST', `${base}/catalogs`, { code: 'proposed_catalog', label: 'Proposed' }))
        .status
    ).toBe(201);
    const structural_changes = [
      { kind: 'catalog.set', entity_id: model, catalog_code: 'proposed_catalog', mode: 'include' },
      { kind: 'identifier.add', entity_id: model, system: 'erp', identifier: 'A-1' }
    ];
    const preview = await call(
      'POST',
      `${base}/entities/${model}/edit-preview`,
      { structural_changes },
      editor
    );
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      catalogs: expect.arrayContaining([
        expect.objectContaining({ code: 'proposed_catalog', included: true })
      ]),
      identifiers: [expect.objectContaining({ system: 'erp', id: 'A-1' })]
    });
    const request = await proposed('ignored', { items: [], structural_changes, submit: true });
    expect(await db.externalIdentifiers.listForEntity('default', model)).toEqual([]);
    expect(await db.catalogs.listOverrides('default', [model])).toEqual([]);
    expect((await act(request.id, 'approve', {}, editor)).status).toBe(403);
    const approved = await act(request.id, 'approve', {}, approver);
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as ChangeRequest).structural?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'catalog', label: 'Proposed', after: true }),
        expect.objectContaining({ kind: 'identifier' })
      ])
    );
    expect(await db.externalIdentifiers.listForEntity('default', model)).toMatchObject([
      { system: 'erp', id: 'A-1' }
    ]);
    expect(await db.catalogs.listOverrides('default', [model])).toMatchObject([
      { catalog_code: 'proposed_catalog', included: true }
    ]);
    // Removing an identifier that is gone makes the request stale
    const removal = await proposed('ignored', {
      items: [],
      structural_changes: [
        { kind: 'identifier.remove', entity_id: model, system: 'erp', identifier: 'A-1' }
      ],
      submit: true
    });
    await db.externalIdentifiers.remove('default', model, 'erp', 'A-1');
    expect((await act(removal.id, 'approve', {}, approver)).status).toBe(409);
  });

  it('requires refresh and resubmission when a structural proposal becomes stale', async () => {
    const categoryId = await category('stale');
    const structural_changes = [
      { kind: 'category.add', entity_id: model, category_id: categoryId }
    ];
    const request = await proposed('ignored', { items: [], structural_changes, submit: true });
    expect(
      (await call('POST', `${base}/entities/${model}/categories`, { category_id: categoryId }))
        .status
    ).toBe(200);
    const review = await call('GET', `${base}/change-requests/${request.id}`);
    expect(((await review.json()) as ChangeRequest).structural?.stale).toBe(true);
    const together = await call(
      'POST',
      `${base}/change-requests/decisions`,
      { ids: [request.id], decision: 'approve' },
      approver
    );
    expect(await together.json()).toMatchObject({
      results: [{ status: 'failed', reason: 'structure_changed' }]
    });
    expect((await act(request.id, 'approve', { overwrite_stale: true }, approver)).status).toBe(
      409
    );
    expect((await act(request.id, 'withdraw')).status).toBe(200);
    expect((await act(request.id, 'reopen')).status).toBe(200);
    expect(
      (await call('PATCH', `${base}/change-requests/${request.id}`, { structural_changes }, editor))
        .status
    ).toBe(200);
    expect((await act(request.id, 'submit')).status).toBe(200);
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(200);
  });

  it('holds structural proposals and decisions to record-level and locale-specific grants', async () => {
    const categoryId = await category('permission');
    const changes = [{ kind: 'category.add', entity_id: model, category_id: categoryId }];
    const request = await proposed('ignored', {
      items: [],
      structural_changes: changes,
      submit: true
    });
    const limit = (userId: string, role_id: string) =>
      db.workspaces.setMemberGrants(
        'default',
        userId,
        [{ role_id, catalogs: [], locales: ['en'], attribute_groups: [] }],
        now
      );
    await limit(editorId, 'editor');
    expect((await propose('ignored', { items: [], structural_changes: changes })).status).toBe(403);
    await limit(approverId, approverRole);
    expect((await act(request.id, 'approve', {}, approver)).status).toBe(403);
    expect((await act(request.id, 'reject', { comment: 'no' }, approver)).status).toBe(403);
    expect(
      await (await call('GET', `${base}/change-requests/count`, undefined, approver)).json()
    ).toMatchObject({ awaiting_me: 0 });
    const asset = await image('alt.jpg');
    const linked = await call('POST', `${base}/entities/${model}/assets`, {
      asset_id: asset,
      role: 'main'
    });
    const { id } = (await linked.json()) as { id: string };
    const alt = await proposed('ignored', {
      items: [],
      structural_changes: [
        { kind: 'asset.alt', entity_id: model, link_id: id, locale: 'en', text: 'English' }
      ],
      submit: true
    });
    expect((await act(alt.id, 'approve', {}, approver)).status).toBe(200);
    expect(await db.assetLinks.listAlt('default', [id])).toMatchObject([
      { locale: 'en', text: 'English' }
    ]);
  });

  it('rejects a save or proposal when the preview changed', async () => {
    const categoryId = await category('preview');
    const structural_changes = [
      { kind: 'category.add', entity_id: model, category_id: categoryId }
    ];
    const preview = await call(
      'POST',
      `${base}/entities/${model}/edit-preview`,
      { structural_changes },
      editor
    );
    expect(preview.status).toBe(200);
    const { revision } = (await preview.json()) as { revision: string };
    expect(
      (await call('POST', `${base}/entities/${model}/categories`, { category_id: categoryId }))
        .status
    ).toBe(200);
    expect(
      (await propose('ignored', { items: [], structural_changes, expected_structure: revision }))
        .status
    ).toBe(409);
    expect(
      (
        await call(
          'POST',
          `${base}/entities/${model}/edits`,
          { items: [], structural_changes, expected_structure: revision },
          editor
        )
      ).status
    ).toBe(409);
  });

  it('rolls back a mixed direct save when any operation is invalid', async () => {
    const categoryId = await category('rollback');
    const response = await call(
      'POST',
      `${base}/entities/${model}/edits`,
      {
        items: [{ attribute_id: sku, locale: '*', channel: '*', value: 'ROLLBACK' }],
        structural_changes: [
          { kind: 'category.add', entity_id: model, category_id: categoryId },
          { kind: 'asset.unlink', entity_id: model, link_id: randomUUID() }
        ]
      },
      editor
    );
    expect(response.status).toBe(404);
    expect(await live()).not.toBe('ROLLBACK');
    expect(await db.categories.listForEntity('default', model)).toEqual([]);
  });
});

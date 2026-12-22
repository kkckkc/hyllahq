import { randomUUID } from 'node:crypto';
import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let editor: string;
let editorId: string;
let other: string;
let approver: string;
let approverId: string;
let approverRole: string;
let group: string;
let model: string;
let sku: string;
let note: string;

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

const setPolicy = (policy: Partial<Record<string, string[]>>, cookie = admin) =>
  call(
    'PUT',
    `${base}/change-policy`,
    { role_ids: [], user_ids: [], attribute_group_ids: [], ...policy },
    cookie
  );

const save = (attribute: string, value: string, cookie: string) =>
  call('PUT', `${base}/entities/${model}/values/${attribute}/*/*/*`, { value }, cookie);

const propose = (attribute: string, value: string, cookie: string) =>
  call(
    'POST',
    `${base}/change-requests`,
    {
      entity_id: model,
      title: 'Change',
      items: [{ attribute_id: attribute, locale: '*', channel: '*', value }]
    },
    cookie
  );

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');

  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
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
  const attribute = async (body: Record<string, unknown>, groups: string[]) =>
    (
      (await (await call('POST', `${base}/attributes`, { group_ids: groups, ...body })).json()) as {
        id: string;
      }
    ).id;
  sku = await attribute({ code: 'sku', label: 'SKU', type: 'text', config: {} }, [group]);
  // An attribute in a group of its own, to be the only one the policy names
  const pricing = randomUUID();
  await db.attributes.createGroup({
    id: pricing,
    workspace_id: 'default',
    code: 'pricing',
    label: 'Pricing',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 1,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group, pricing]);
  note = await attribute({ code: 'price_note', label: 'Price note', type: 'text', config: {} }, [
    pricing
  ]);

  const role = (await (
    await call('POST', `${base}/roles`, {
      label: 'Approver',
      capabilities: ['workspace.view', 'data.view', 'data.edit', 'data.approve']
    })
  ).json()) as { id: string };
  approverRole = role.id;
  editorId = await createUser('editor', ['editor']);
  approverId = await createUser('approver', [role.id]);
  await createUser('other', ['editor']);
  editor = await login('editor');
  other = await login('other');
  approver = await login('approver');
});

afterEach(() => db.core.close());

describe('change policy', () => {
  it('saves directly until a policy names the user', async () => {
    expect((await save(sku, 'A-1', editor)).status).toBe(200);
    expect((await setPolicy({ user_ids: [editorId] })).status).toBe(200);

    const refused = await save(sku, 'A-2', editor);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('proposed');
    expect((await save(sku, 'A-3', other)).status).toBe(200);
  });

  it('lets a named user propose, and an approver apply it', async () => {
    await setPolicy({ role_ids: ['editor'] });
    expect((await save(sku, 'A-1', editor)).status).toBe(403);
    expect((await save(sku, 'A-1', other)).status).toBe(403);

    const created = await propose(sku, 'A-4', editor);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect((await call('POST', `${base}/change-requests/${id}/submit`, {}, editor)).status).toBe(
      200
    );
    expect((await call('POST', `${base}/change-requests/${id}/approve`, {}, approver)).status).toBe(
      200
    );
    const live = (await (
      await call('GET', `${base}/entities/${model}/values/${sku}/*/*/*`)
    ).json()) as { value?: unknown };
    expect(live.value).toBe('A-4');
  });

  it('refuses the direct application of edits, which a named user proposes instead', async () => {
    await setPolicy({ user_ids: [editorId] });
    const response = await call(
      'POST',
      `${base}/entities/${model}/edits`,
      { items: [{ attribute_id: sku, locale: '*', channel: '*', value: 'A-5' }] },
      editor
    );
    expect(response.status).toBe(403);
  });

  it('holds values of a named attribute group to proposals for everyone', async () => {
    await setPolicy({
      attribute_group_ids: [
        (await db.attributes.listGroups('default')).find(g => g.code === 'pricing')!.id
      ]
    });

    expect((await save(sku, 'A-1', editor)).status).toBe(200);
    expect((await save(note, 'x', editor)).status).toBe(403);
    expect((await save(note, 'x', admin)).status).toBe(403);
    expect((await propose(note, 'x', editor)).status).toBe(201);
  });

  it('reports the requirement on the workspace of the user it concerns', async () => {
    await setPolicy({ user_ids: [editorId] });
    const workspaces = async (cookie: string) =>
      (await (await call('GET', '/workspaces', undefined, cookie)).json()) as {
        id: string;
        must_propose?: { all: boolean };
      }[];
    expect((await workspaces(editor)).find(w => w.id === 'default')?.must_propose?.all).toBe(true);
    expect((await workspaces(other)).find(w => w.id === 'default')?.must_propose).toBeUndefined();
  });

  it('is changed only by those who manage members, and is audited', async () => {
    expect((await setPolicy({ user_ids: [editorId] }, editor)).status).toBe(403);
    expect((await setPolicy({ user_ids: [editorId] })).status).toBe(200);
    await setPolicy({});

    const entries = (await (await call('GET', `${base}/audit?kind=change_policy`)).json()) as {
      items: AuditEntry[];
    };
    expect(entries.items.map(entry => entry.action).sort()).toEqual(['create', 'delete']);
  });

  it('refuses a role, user or attribute group that does not exist', async () => {
    expect((await setPolicy({ role_ids: ['nope'] })).status).toBe(400);
    expect((await setPolicy({ user_ids: [randomUUID()] })).status).toBe(400);
    expect((await setPolicy({ attribute_group_ids: [randomUUID()] })).status).toBe(400);
    expect(approverId).toBeTruthy();
    expect(approverRole).toBeTruthy();
  });

  it('refuses to restore the values of an attribute that has to be proposed', async () => {
    expect((await save(sku, 'A-1', admin)).status).toBe(200);
    expect((await save(note, 'Low', admin)).status).toBe(200);
    const history = `${base}/entities/${model}/history`;
    const { items } = (await (await call('GET', history)).json()) as {
      items: { sequence: number }[];
    };
    expect((await save(sku, 'A-2', admin)).status).toBe(200);
    expect((await save(note, 'High', admin)).status).toBe(200);
    const groups = (await db.attributes.listMemberships('default'))
      .filter(membership => membership.attribute_id === note)
      .map(membership => membership.group_id);
    expect((await setPolicy({ attribute_group_ids: groups })).status).toBe(200);

    const restore = (attribute?: string) =>
      call(
        'POST',
        `${history}/${items[0]!.sequence}/restore`,
        attribute && { target: { kind: 'value', target_key: `${attribute}||||ui` } },
        editor
      );
    const refused = await restore(note);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('proposed');
    // The whole version would change it too
    expect((await restore()).status).toBe(403);
    expect((await restore(sku)).status).toBe(200);
  });
});

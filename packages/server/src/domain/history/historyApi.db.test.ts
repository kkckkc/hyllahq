import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  const now = new Date();
  const memberUser = await db.auth.createUser({
    id: randomUUID(),
    username: 'member',
    email: null,
    display_name: 'member',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', memberUser.id, ['viewer'], new Date());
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
  member = await login('member');
});

afterEach(() => db.core.close());

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const base = '/workspaces/default';

const post = async (path: string, body: unknown) => {
  const response = await call('POST', `${base}${path}`, body);
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
};

type Version = {
  sequence: number;
  change_count: number;
  message: string | null;
};
type Change = {
  kind: string;
  target_key: string;
  old_value: unknown;
  new_value: unknown;
};

const versions = async (id: string, cookie = admin) => {
  const response = await call('GET', `${base}/entities/${id}/history`, undefined, cookie);
  expect(response.status).toBe(200);
  return ((await response.json()) as { items: Version[] }).items;
};

const setup = async () => {
  const group = await post('/attribute-groups', {
    code: 'general',
    label: 'General'
  });
  const title = await post('/attributes', {
    code: 'title',
    label: 'Title',
    type: 'text',
    config: {},
    group_ids: [group.id]
  });
  const type = await post('/entity-types', {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id],
    identifier_types: [
      { code: 'erp', label: 'ERP', format: 'text' },
      { code: 'gtin', label: 'GTIN', format: 'text' }
    ]
  });
  return { title, type };
};

const put = (entityId: string, attributeId: string, value: unknown) =>
  call('PUT', `${base}/entities/${entityId}/values/${attributeId}/*/*/*`, {
    value
  });

describe('version history API', () => {
  it('needs data.view in the workspace and a known record', async () => {
    const { type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    const path = `${base}/entities/${entity.id}/history`;
    expect((await call('GET', path, undefined, '')).status).toBe(401);
    expect((await call('GET', path, undefined, member)).status).toBe(200);
    expect((await call('POST', `${path}/1/restore`, undefined, member)).status).toBe(403);
  });

  it('makes a create with its first values one version', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', {
      entity_type_id: type.id,
      values: [{ attribute_id: title.id, locale: '*', channel: '*', value: 'Shoe' }]
    });
    const list = await versions(entity.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.change_count).toBeGreaterThan(1);
  });

  it('versions each change, and compares two versions as a net change', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect((await put(entity.id, title.id, 'Shoe')).status).toBe(200);
    expect((await put(entity.id, title.id, 'Boot')).status).toBe(200);
    expect((await put(entity.id, title.id, 'Sandal')).status).toBe(200);
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);

    const list = await versions(entity.id);
    expect(list).toHaveLength(5);
    const [archived, sandal, boot, shoe, created] = list as [
      Version,
      Version,
      Version,
      Version,
      Version
    ];

    const compared = await call(
      'GET',
      `${base}/entities/${entity.id}/history-compare?from=${shoe.sequence}&to=${sandal.sequence}`
    );
    const { changes } = (await compared.json()) as { changes: Change[] };
    expect(changes).toEqual([
      expect.objectContaining({
        kind: 'value',
        old_value: { state: 'active', value: 'Shoe' },
        new_value: { state: 'active', value: 'Sandal' }
      })
    ]);

    const one = await call('GET', `${base}/entities/${entity.id}/history/${archived.sequence}`);
    const detail = (await one.json()) as { changes: Change[] };
    expect(detail.changes).toEqual([
      {
        kind: 'field',
        target_key: 'status',
        old_value: 'draft',
        new_value: 'archived'
      }
    ]);
    expect(boot.sequence).toBeGreaterThan(created.sequence);
    expect((await call('GET', `${base}/entities/${entity.id}/history/9999`)).status).toBe(404);
  });

  it('restores a version as a new version and keeps the earlier ones', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect((await put(entity.id, title.id, 'Shoe')).status).toBe(200);
    const [shoe] = await versions(entity.id);
    expect((await put(entity.id, title.id, 'Boot')).status).toBe(200);
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);

    const restored = await call(
      'POST',
      `${base}/entities/${entity.id}/history/${shoe!.sequence}/restore`
    );
    expect(restored.status).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };

    const list = await versions(entity.id);
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({
      sequence,
      message: `Restored version ${shoe!.sequence}`
    });

    const values = await call('GET', `${base}/entities/${entity.id}/values?locale=*&channel=*`);
    expect(await values.json()).toEqual([expect.objectContaining({ value: 'Shoe' })]);
    const current = await call('GET', `${base}/entities/${entity.id}`);
    expect(await current.json()).toMatchObject({ status: 'draft' });

    // Nothing differs now
    const again = await call('POST', `${base}/entities/${entity.id}/history/${sequence}/restore`);
    expect(await again.json()).toEqual({ sequence: null });
  });

  it('refuses to restore to before the record existed', async () => {
    const { type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);
    const response = await call('POST', `${base}/entities/${entity.id}/history/1/restore`);
    expect(response.status).toBe(400);
  });

  it('refuses to restore an identifier whose type is gone', async () => {
    const { type } = await setup();
    const { id } = await post('/entities', { entity_type_id: type.id });
    const identifiers = `${base}/entities/${id}/identifiers`;
    await call('POST', identifiers, { system: 'erp', identifier: '42' });
    const held = (await versions(id))[0]!;
    await call('DELETE', `${identifiers}/erp/42`);
    const erp = `${base}/entity-types/${type.id}/identifier-types/erp`;
    expect((await call('DELETE', erp)).status).toBe(200);

    const restore = () => call('POST', `${base}/entities/${id}/history/${held.sequence}/restore`);
    const refused = await restore();
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('cannot have erp identifiers');
    await post(`/entity-types/${type.id}/identifier-types`, {
      code: 'erp',
      label: 'ERP',
      format: 'text'
    });
    expect((await restore()).status).toBe(200);
    expect(await (await call('GET', identifiers)).json()).toMatchObject([{ id: '42' }]);
  });

  it('versions relations, categories and identifiers on the records they concern', async () => {
    const { type } = await setup();
    const a = await post('/entities', { entity_type_id: type.id });
    const b = await post('/entities', { entity_type_id: type.id });
    await post('/relation-types', { code: 'related', label: 'Related' });
    const relation = await post('/relations', {
      type_code: 'related',
      source_id: a.id,
      target_id: b.id
    });
    expect(
      (
        await call('POST', `${base}/entities/${a.id}/identifiers`, {
          system: 'erp',
          identifier: '42'
        })
      ).status
    ).toBe(200);

    const keys = async (id: string) => {
      const list = await versions(id);
      const out: Change[] = [];
      for (const version of list) {
        const detail = await call('GET', `${base}/entities/${id}/history/${version.sequence}`);
        out.push(...((await detail.json()) as { changes: Change[] }).changes);
      }
      return out;
    };
    expect((await keys(a.id)).map(c => c.kind)).toEqual(
      expect.arrayContaining(['relation', 'identifier'])
    );
    expect((await keys(b.id)).map(c => c.kind)).toContain('relation');

    // Restoring the version after creation removes both again
    const first = (await versions(a.id)).at(-1)!;
    expect(
      (await call('POST', `${base}/entities/${a.id}/history/${first.sequence}/restore`)).status
    ).toBe(200);
    expect((await call('GET', `${base}/entities/${a.id}/identifiers`)).status).toBe(200);
    expect(await db.relations.getRelation('default', relation.id)).toBeNull();
  });
});

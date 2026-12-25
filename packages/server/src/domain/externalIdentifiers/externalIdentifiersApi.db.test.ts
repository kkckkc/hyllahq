import { randomUUID } from 'node:crypto';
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

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;
let typeId: string;
let parent: string;
let variant: string;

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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const add = (entity: string, system: string, identifier: string, cookie = admin) =>
  call('POST', `${base}/entities/${entity}/identifiers`, { system, identifier }, cookie);

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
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

  typeId = randomUUID();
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
  await allowIdentifiers(db, typeId, 'erp', 'gtin', 'supplier');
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
  const entity = async (parentId: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parentId,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  parent = await entity(null);
  variant = await entity(parent);
});

afterEach(() => db.core.close());

describe('external identifiers API', () => {
  it('adds and lists identifiers on an entity', async () => {
    expect((await add(parent, 'erp', '1001')).status).toBe(200);
    expect((await add(parent, 'gtin', '7350000000001')).status).toBe(200);
    const list = await (await call('GET', `${base}/entities/${parent}/identifiers`)).json();
    expect(list).toMatchObject([
      { system: 'erp', id: '1001' },
      { system: 'gtin', id: '7350000000001' }
    ]);
  });

  it('is unique within a system', async () => {
    await add(parent, 'erp', '1001');
    expect((await add(variant, 'erp', '1001')).status).toBe(409);
    expect((await add(variant, 'supplier', '1001')).status).toBe(200);
  });

  it('looks an entity up by identifier at any variant level', async () => {
    await add(parent, 'erp', 'P-1');
    await add(variant, 'erp', 'P-1-RED');
    const found = async (identifier: string) =>
      (await (await call('GET', `${base}/identifiers/erp/${identifier}`)).json()) as {
        id: string;
        parent_id: string | null;
      };
    expect(await found('P-1')).toMatchObject({ id: parent, parent_id: null });
    expect(await found('P-1-RED')).toMatchObject({
      id: variant,
      parent_id: parent
    });
    expect((await call('GET', `${base}/identifiers/erp/nope`)).status).toBe(404);
  });

  it('removes an identifier', async () => {
    await add(parent, 'erp', '1001');
    const path = `${base}/entities/${parent}/identifiers/erp/1001`;
    expect((await call('DELETE', path)).status).toBe(200);
    expect((await call('DELETE', path)).status).toBe(404);
    expect((await call('GET', `${base}/identifiers/erp/1001`)).status).toBe(404);
  });

  it('answers 404 for an unknown entity', async () => {
    expect((await add(randomUUID(), 'erp', '1')).status).toBe(404);
    expect((await call('GET', `${base}/entities/${randomUUID()}/identifiers`)).status).toBe(404);
  });

  it('lets anyone read but only administrators change', async () => {
    await add(parent, 'erp', '1001');
    expect((await add(parent, 'erp', '1002', member)).status).toBe(403);
    expect(
      (await call('DELETE', `${base}/entities/${parent}/identifiers/erp/1001`, undefined, member))
        .status
    ).toBe(403);
    expect(
      (await call('GET', `${base}/entities/${parent}/identifiers`, undefined, member)).status
    ).toBe(200);
    expect((await call('GET', `${base}/identifiers/erp/1001`, undefined, member)).status).toBe(200);
  });
});

describe('identifier types API', () => {
  const types = (id = typeId) => `${base}/entity-types/${id}/identifier-types`;
  const gln = { code: 'gln', label: 'GLN', format: 'digits' };

  it('adds, lists with their use, changes and deletes types, and logs it', async () => {
    expect((await call('POST', types(), gln)).status).toBe(201);
    expect((await call('POST', types(), gln)).status).toBe(409);
    expect((await call('POST', types(), { ...gln, code: 'a|b' })).status).toBe(400);
    expect((await call('POST', types(randomUUID()), gln)).status).toBe(404);
    await add(parent, 'gln', '1');
    await add(parent, 'gln', '2');
    await add(variant, 'gln', '3');

    const changed = await call('PATCH', `${types()}/gln`, { label: 'Location' });
    expect(await changed.json()).toEqual({ ...gln, label: 'Location' });
    const list = (await (await call('GET', types())).json()) as { code: string }[];
    expect(list.at(-1)).toEqual({ ...gln, label: 'Location', usage_count: 2 });
    const [type] = (await (await call('GET', `${base}/entity-types`)).json()) as {
      identifier_types: { code: string }[];
    }[];
    expect(type!.identifier_types.map(({ code }) => code)).toEqual([
      'erp',
      'gtin',
      'supplier',
      'gln'
    ]);

    const refused = await call('DELETE', `${types()}/gln`);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain('in use on 2 records');
    expect((await add(parent, 'gln', '4')).status).toBe(200);

    expect((await call('DELETE', `${types()}/supplier`)).status).toBe(200);
    expect((await call('DELETE', `${types()}/supplier`)).status).toBe(404);
    expect((await call('PATCH', `${types()}/supplier`, { label: 'x' })).status).toBe(404);
    const { items } = (await (await call('GET', `${base}/audit`)).json()) as {
      items: { target_kind: string }[];
    };
    expect(items.filter(item => item.target_kind === 'entity_type')).toHaveLength(3);
  });

  it('refuses identifiers of other types and in another format', async () => {
    const unknown = await add(parent, 'sku', '1');
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain('allowed: erp, gtin, supplier');
    await call('PATCH', `${types()}/gtin`, { format: 'gtin' });
    expect((await add(parent, 'gtin', '4006381333932')).status).toBe(400);
    expect((await add(parent, 'gtin', '4006381333931')).status).toBe(200);
  });

  it('cannot be set on the entity type of a plugin', async () => {
    const id = randomUUID();
    await db.entities.createEntityType({
      id,
      workspace_id: 'default',
      code: 'dpp.passport',
      label: 'Passport',
      plugin: 'dpp',
      sort_order: 1,
      created_at: now,
      updated_at: now
    });
    expect((await call('POST', types(id), gln)).status).toBe(403);
  });

  it('lets anyone read but only administrators change', async () => {
    expect((await call('GET', types(), undefined, member)).status).toBe(200);
    expect((await call('POST', types(), gln, member)).status).toBe(403);
    expect((await call('PATCH', `${types()}/erp`, { label: 'x' }, member)).status).toBe(403);
    expect((await call('DELETE', `${types()}/erp`, undefined, member)).status).toBe(403);
  });
});

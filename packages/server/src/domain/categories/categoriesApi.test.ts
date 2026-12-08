import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;
let product: string;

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

const createTree = (code: string, kind = 'channel', cookie = admin) =>
  call('POST', `${base}/category-trees`, { code, label: code, kind }, cookie);

const createCategory = async (tree: string, code: string, parentId: string | null = null) => {
  const response = await call('POST', `${base}/category-trees/${tree}/categories`, {
    code,
    label: code,
    parent_id: parentId
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; parent_id: string | null };
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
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
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  member = await login('member');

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
  product = randomUUID();
  await db.entities.createEntity({
    id: product,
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
});

afterEach(() => db.core.close());

describe('category trees API', () => {
  it('creates, lists, updates and deletes trees', async () => {
    expect((await createTree('master', 'master')).status).toBe(201);
    expect((await createTree('google')).status).toBe(201);

    const list = await (await call('GET', `${base}/category-trees`, undefined, member)).json();
    expect(list.map((tree: { code: string }) => tree.code)).toEqual(['google', 'master']);

    const updated = await call('PATCH', `${base}/category-trees/google`, { label: 'Google' });
    expect((await updated.json()).label).toBe('Google');

    expect((await call('DELETE', `${base}/category-trees/google`)).status).toBe(200);
    expect((await call('GET', `${base}/category-trees/google/categories`)).status).toBe(404);
  });

  it('allows one master, which cannot be deleted', async () => {
    await createTree('master', 'master');
    expect((await createTree('second', 'master')).status).toBe(409);
    expect((await call('DELETE', `${base}/category-trees/master`)).status).toBe(409);
  });

  it('rejects a duplicate code and an unknown channel', async () => {
    await createTree('google');
    expect((await createTree('google')).status).toBe(409);
    const response = await call('POST', `${base}/category-trees`, {
      code: 'web',
      label: 'Web',
      channel_code: 'nope'
    });
    expect(response.status).toBe(400);
  });

  it('lets only administrators change trees and categories', async () => {
    expect((await createTree('google', 'channel', member)).status).toBe(403);
    await createTree('google');
    const response = await call(
      'POST',
      `${base}/category-trees/google/categories`,
      { code: 'a', label: 'A' },
      member
    );
    expect(response.status).toBe(403);
    expect(
      (await call('GET', `${base}/category-trees/google/categories`, undefined, member)).status
    ).toBe(200);
  });

  it('refuses to delete a tree that has categories', async () => {
    await createTree('google');
    await createCategory('google', 'a');
    expect((await call('DELETE', `${base}/category-trees/google`)).status).toBe(409);
  });
});

describe('categories API', () => {
  it('builds a nested tree and rejects a parent from another tree', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const root = await createCategory('master', 'garden');
    const child = await createCategory('master', 'tools', root.id);
    expect(child.parent_id).toBe(root.id);

    const crossTree = await call('POST', `${base}/category-trees/google/categories`, {
      code: 'x',
      label: 'X',
      parent_id: root.id
    });
    expect(crossTree.status).toBe(400);
    expect((await createCategory('google', 'garden')).id).not.toBe(root.id);
  });

  it('moves a subtree and rejects cycles', async () => {
    await createTree('master', 'master');
    const a = await createCategory('master', 'a');
    const b = await createCategory('master', 'b', a.id);
    const c = await createCategory('master', 'c', b.id);

    expect(
      (await call('POST', `${base}/categories/${a.id}/move`, { parent_id: c.id })).status
    ).toBe(409);
    expect(
      (await call('POST', `${base}/categories/${a.id}/move`, { parent_id: a.id })).status
    ).toBe(409);
    const moved = await call('POST', `${base}/categories/${c.id}/move`, { parent_id: null });
    expect(moved.status).toBe(200);
    expect((await moved.json()).parent_id).toBeNull();
  });

  it('rejects a move to another tree', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const a = await createCategory('master', 'a');
    const other = await createCategory('google', 'b');
    const response = await call('POST', `${base}/categories/${a.id}/move`, { parent_id: other.id });
    expect(response.status).toBe(400);
  });

  it('updates a category and refuses to delete one in use', async () => {
    await createTree('master', 'master');
    const parent = await createCategory('master', 'parent');
    const child = await createCategory('master', 'child', parent.id);

    const updated = await call('PATCH', `${base}/categories/${child.id}`, {
      label: 'Child',
      sort_order: 3
    });
    expect(await updated.json()).toMatchObject({ label: 'Child', sort_order: 3 });

    expect((await call('DELETE', `${base}/categories/${parent.id}`)).status).toBe(409);
    expect((await call('DELETE', `${base}/categories/${child.id}`)).status).toBe(200);
    expect((await call('DELETE', `${base}/categories/${parent.id}`)).status).toBe(200);
  });
});

describe('classification API', () => {
  it('places a product in categories of several trees', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const shoes = await createCategory('master', 'shoes');
    const apparel = await createCategory('google', 'apparel');

    for (const category of [shoes, apparel]) {
      const response = await call('POST', `${base}/entities/${product}/categories`, {
        category_id: category.id
      });
      expect(response.status).toBe(200);
    }

    const list = await (
      await call('GET', `${base}/entities/${product}/categories`, undefined, member)
    ).json();
    expect(list.map((item: { tree_code: string }) => item.tree_code)).toEqual(['google', 'master']);

    const entities = await (
      await call('GET', `${base}/categories/${shoes.id}/entities`, undefined, member)
    ).json();
    expect(entities.map((item: { id: string }) => item.id)).toEqual([product]);
  });

  it('removes a placement and blocks non-administrators', async () => {
    await createTree('master', 'master');
    const shoes = await createCategory('master', 'shoes');
    const body = { category_id: shoes.id };
    expect(
      (await call('POST', `${base}/entities/${product}/categories`, body, member)).status
    ).toBe(403);
    await call('POST', `${base}/entities/${product}/categories`, body);
    const path = `${base}/entities/${product}/categories/${shoes.id}`;
    expect((await call('DELETE', path, undefined, member)).status).toBe(403);
    expect((await call('DELETE', path)).status).toBe(200);
    expect((await call('DELETE', path)).status).toBe(404);
  });

  it('reports an unknown entity or category', async () => {
    await createTree('master', 'master');
    const shoes = await createCategory('master', 'shoes');
    expect(
      (await call('POST', `${base}/entities/${randomUUID()}/categories`, { category_id: shoes.id }))
        .status
    ).toBe(404);
    expect(
      (await call('POST', `${base}/entities/${product}/categories`, { category_id: randomUUID() }))
        .status
    ).toBe(404);
  });
});

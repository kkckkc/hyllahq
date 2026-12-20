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

type Entry = {
  sequence: number;
  actor: string | null;
  target_kind: string;
  target_id: string;
  target_label: string | null;
  action: string;
  schema_version: number | null;
  entity_id: string | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
};

const list = async (query = '', cookie = admin) => {
  const response = await call('GET', `${base}/audit${query}`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as { items: Entry[]; total: number };
};

const post = async (path: string, body: unknown) => {
  const response = await call('POST', `${base}${path}`, body);
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
};

describe('audit log API', () => {
  it('requires a signed in user, the audit.view capability and a known workspace', async () => {
    expect((await call('GET', `${base}/audit`, undefined, '')).status).toBe(401);
    expect((await call('GET', `${base}/audit`, undefined, member)).status).toBe(403);
    expect((await call('GET', '/workspaces/nope/audit')).status).toBe(404);
  });

  it('records who changed a definition, with the old and new value and a schema version', async () => {
    const group = await post('/attribute-groups', {
      code: 'general',
      label: 'General'
    });
    const attribute = await post('/attributes', {
      code: 'title',
      label: 'Title',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    expect(
      (
        await call('PATCH', `${base}/attributes/${attribute.id}`, {
          label: 'Product title'
        })
      ).status
    ).toBe(200);

    const { items, total } = await list(`?target_id=${attribute.id}`);
    expect(total).toBe(2);
    const [update, created] = items as [Entry, Entry];
    const adminId = (await db.auth.getUserByUsername('admin'))!.id;

    expect(created).toMatchObject({
      action: 'create',
      target_kind: 'attribute',
      target_label: 'title',
      schema_version: 1,
      actor: adminId,
      old_value: null
    });
    expect(update).toMatchObject({
      action: 'update',
      schema_version: 2,
      old_value: { label: 'Title' },
      new_value: { label: 'Product title' }
    });
    expect(update.sequence).toBeGreaterThan(created.sequence);
  });

  it('records groups, entity types and families, also after they are deleted', async () => {
    const group = await post('/attribute-groups', {
      code: 'seo',
      label: 'SEO'
    });
    const type = await post('/entity-types', {
      code: 'product',
      label: 'Product'
    });
    const family = await post(`/entity-types/${type.id}/families`, {
      code: 'shoes',
      label: 'Shoes'
    });
    expect((await call('DELETE', `${base}/families/${family.id}`)).status).toBe(200);
    expect((await call('DELETE', `${base}/attribute-groups/${group.id}`)).status).toBe(200);

    const kinds = (await list()).items.map(item => `${item.target_kind}:${item.action}`);
    expect(kinds).toContain('attribute_group:delete');
    expect(kinds).toContain('entity_type:create');
    expect(kinds).toContain('family:create');
    expect(kinds).toContain('family:delete');

    const deleted = (await list(`?target_id=${family.id}&action=delete`)).items[0]!;
    expect(deleted.target_label).toBe('shoes');
    expect(deleted.old_value).toMatchObject({ code: 'shoes' });
  });

  it('records locales, catalogs, channels, category trees and categories', async () => {
    const send = async (method: string, path: string, body?: unknown) =>
      expect((await call(method, `${base}${path}`, body)).status).toBeLessThan(300);
    await send('POST', '/locales', {
      code: 'fi-FI',
      label: 'Finnish',
      fallback_code: null
    });
    await send('PATCH', '/locales/fi-FI', { label: 'Suomi' });
    await send('POST', '/catalogs', { code: 'nordic', label: 'Nordic' });
    await send('POST', '/category-trees', {
      code: 'web',
      label: 'Web',
      kind: 'channel',
      catalog_code: 'nordic'
    });
    const category = await post('/category-trees/web/categories', {
      code: 'shoes',
      label: 'Shoes'
    });
    const boots = await post('/category-trees/web/categories', {
      code: 'boots',
      label: 'Boots'
    });
    await send('POST', `/categories/${boots.id}/move`, {
      parent_id: category.id
    });
    await send('POST', '/channels', {
      code: 'shop',
      label: 'Shop',
      catalog_code: 'nordic',
      locale_codes: ['fi-FI']
    });
    await send('DELETE', '/channels/shop');
    await send('DELETE', `/categories/${boots.id}`);

    const kinds = (await list('?limit=100')).items.map(
      item => `${item.target_kind}:${item.action}`
    );
    expect(kinds).toEqual(
      expect.arrayContaining([
        'locale:create',
        'locale:update',
        'catalog:create',
        'category_tree:create',
        'category:create',
        'category:move',
        'category:delete',
        'channel:create',
        'channel:delete'
      ])
    );

    const [renamed] = (await list('?kind=locale&action=update')).items;
    expect(renamed).toMatchObject({
      target_id: 'fi-FI',
      schema_version: 2,
      old_value: { label: 'Finnish' },
      new_value: { label: 'Suomi' }
    });
    const [deleted] = (await list('?kind=channel&action=delete')).items;
    expect(deleted?.old_value).toMatchObject({
      code: 'shop',
      locale_codes: ['fi-FI']
    });
  });

  it('records the lifecycle and values of a record', async () => {
    const group = await post('/attribute-groups', {
      code: 'general',
      label: 'General'
    });
    const attribute = await post('/attributes', {
      code: 'title',
      label: 'Title',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    const type = await post('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    });
    const entity = await post('/entities', { entity_type_id: type.id });
    const valuePath = `${base}/entities/${entity.id}/values/${attribute.id}/*/*/*`;
    expect((await call('PUT', valuePath, { value: 'Shoe' })).status).toBe(200);
    expect((await call('PUT', valuePath, { value: 'Boot' })).status).toBe(200);
    expect((await call('DELETE', valuePath)).status).toBe(200);
    expect((await call('DELETE', `${base}/entities/${entity.id}`)).status).toBe(200);

    const history = (await list(`?entity_id=${entity.id}`)).items;
    expect(history.map(item => `${item.target_kind}:${item.action}`)).toEqual([
      'entity:delete',
      'value:delete',
      'value:update',
      'value:create',
      'entity:create'
    ]);
    const update = history.find(item => item.action === 'update')!;
    expect(update).toMatchObject({
      target_label: 'title',
      old_value: { value: 'Shoe' },
      new_value: { value: 'Boot' }
    });
  });

  it('filters by kind, action, actor and text, and pages the result', async () => {
    await post('/attribute-groups', { code: 'alpha', label: 'Alpha' });
    await post('/attribute-groups', { code: 'beta', label: 'Beta' });
    await post('/entity-types', { code: 'product', label: 'Product' });

    expect((await list('?kind=attribute_group')).total).toBe(2);
    expect((await list('?kind=attribute_group&q=alp')).total).toBe(1);
    expect((await list('?q=100%25')).total).toBe(0);
    expect((await list('?action=delete')).total).toBe(0);
    expect((await list('?actor=somebody-else')).total).toBe(0);
    expect((await list('?from=2999-01-01T00:00:00Z')).total).toBe(0);

    const page = await list('?limit=1&offset=1');
    // The three changes and the sign-in of the member
    expect(page.total).toBe(5);
    expect(page.items).toHaveLength(1);
  });
});

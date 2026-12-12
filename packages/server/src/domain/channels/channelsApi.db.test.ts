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
const base = '/workspaces/default/channels';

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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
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
    created_at: new Date(),
    updated_at: new Date()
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
  for (const code of ['en', 'sv-SE']) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });
  }
});

afterEach(() => db.core.close());

const createChannel = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', base, { label: body['code'], ...body }, cookie);

describe('channels', () => {
  it('creates, lists, updates and deletes a channel', async () => {
    const created = await createChannel({
      code: 'web',
      locale_codes: ['sv-SE', 'en']
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      code: 'web',
      locale_codes: ['en', 'sv-SE'],
      syndication_level: null
    });

    const listed = await call('GET', base, undefined, member);
    expect(((await listed.json()) as unknown[]).length).toBe(1);

    const updated = await call('PATCH', `${base}/web`, {
      label: 'Web shop',
      locale_codes: ['en'],
      syndication_level: 2
    });
    expect(await updated.json()).toMatchObject({
      label: 'Web shop',
      locale_codes: ['en'],
      syndication_level: 2
    });

    // Fields left out are kept
    const kept = await call('PATCH', `${base}/web`, { label: 'Shop' });
    expect(await kept.json()).toMatchObject({
      locale_codes: ['en'],
      syndication_level: 2
    });
    const cleared = await call('PATCH', `${base}/web`, {
      syndication_level: null
    });
    expect(await cleared.json()).toMatchObject({ syndication_level: null });

    expect((await call('DELETE', `${base}/web`)).status).toBe(200);
    expect((await call('DELETE', `${base}/web`)).status).toBe(404);
  });

  it('keeps currencies and attribute mappings, and shapes the export with them', async () => {
    const attribute = (code: string, type: string) =>
      db.attributes.createAttribute({
        id: code,
        workspace_id: 'default',
        code,
        label: code,
        description: '',
        type,
        config: {},
        scope_kind: 'global',
        scope_id: null,
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui', '*'],
        sort_order: 0,
        archived: false,
        created_at: new Date(),
        updated_at: new Date()
      } as never);
    await attribute('brand', 'text');
    await attribute('price', 'price');

    const created = await createChannel({
      code: 'web',
      currency_codes: ['SEK', 'EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: ' manufacturer ' }]
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      currency_codes: ['EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: 'manufacturer' }]
    });

    // Fields left out are kept
    const kept = await call('PATCH', `${base}/web`, { label: 'Web shop' });
    expect(await kept.json()).toMatchObject({
      currency_codes: ['EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: 'manufacturer' }]
    });

    expect((await call('PATCH', `${base}/web`, { currency_codes: ['sek'] })).status).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/web`, {
          attribute_mappings: [{ attribute_id: 'missing', target_field: 'x' }]
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/web`, {
          attribute_mappings: [
            { attribute_id: 'brand', target_field: 'x' },
            { attribute_id: 'price', target_field: 'x' }
          ]
        })
      ).status
    ).toBe(400);
    expect((await call('GET', `${base}/web/export`)).status).toBe(200);
  });

  it('lets only administrators make changes', async () => {
    expect((await createChannel({ code: 'web' }, member)).status).toBe(403);
    await createChannel({ code: 'web' });
    expect((await call('PATCH', `${base}/web`, { label: 'x' }, member)).status).toBe(403);
    expect((await call('DELETE', `${base}/web`, undefined, member)).status).toBe(403);
  });

  it('rejects a duplicate code, a bad code and an unknown locale', async () => {
    await createChannel({ code: 'web' });
    expect((await createChannel({ code: 'web' })).status).toBe(409);
    expect((await createChannel({ code: 'Web' })).status).toBe(400);
    expect((await createChannel({ code: 'print', locale_codes: ['de'] })).status).toBe(400);
    expect((await call('GET', base)).status).toBe(200);
    expect(((await (await call('GET', base)).json()) as unknown[]).length).toBe(1);
    expect((await call('PATCH', `${base}/web`, { locale_codes: ['de'] })).status).toBe(400);
  });

  it('releases its category trees when a channel is deleted', async () => {
    await call('POST', '/workspaces/default/category-trees', {
      code: 'shop',
      label: 'Shop'
    });
    await createChannel({
      code: 'web',
      category_trees: [{ tree_code: 'shop', role: 'navigation' }]
    });
    expect((await call('DELETE', '/workspaces/default/category-trees/shop')).status).toBe(409);
    expect((await call('DELETE', `${base}/web`)).status).toBe(200);
    expect((await call('DELETE', '/workspaces/default/category-trees/shop')).status).toBe(200);
  });
});

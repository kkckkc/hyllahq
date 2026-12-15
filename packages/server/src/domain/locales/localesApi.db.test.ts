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
const base = '/workspaces/default/locales';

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

const createLocale = (code: string, fallback_code: string | null = null, cookie = admin) =>
  call('POST', base, { code, label: code, fallback_code }, cookie);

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
});

afterEach(() => db.core.close());

describe('locales', () => {
  it('creates, lists, updates and deletes a locale', async () => {
    expect((await createLocale('en')).status).toBe(201);
    const created = await createLocale('sv-SE', 'en');
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      code: 'sv-SE',
      fallback_code: 'en'
    });

    const listed = await call('GET', base, undefined, member);
    expect(((await listed.json()) as { code: string }[]).map(l => l.code)).toEqual(['en', 'sv-SE']);

    const updated = await call('PATCH', `${base}/sv-SE`, {
      label: 'Swedish',
      fallback_code: null
    });
    expect(await updated.json()).toMatchObject({
      label: 'Swedish',
      fallback_code: null,
      enabled: true
    });
    const off = await call('PATCH', `${base}/sv-SE`, { enabled: false });
    expect(await off.json()).toMatchObject({
      label: 'Swedish',
      enabled: false
    });
    const on = await call('PATCH', `${base}/sv-SE`, { enabled: true });
    expect(await on.json()).toMatchObject({ enabled: true, review_translations: false });
    const reviewed = await call('PATCH', `${base}/sv-SE`, { review_translations: true });
    expect(await reviewed.json()).toMatchObject({ enabled: true, review_translations: true });

    expect((await call('DELETE', `${base}/sv-SE`)).status).toBe(200);
    expect((await call('DELETE', `${base}/sv-SE`)).status).toBe(404);
  });

  it('lets only administrators make changes', async () => {
    expect((await createLocale('en', null, member)).status).toBe(403);
    await createLocale('en');
    expect((await call('PATCH', `${base}/en`, { label: 'x' }, member)).status).toBe(403);
    expect((await call('DELETE', `${base}/en`, undefined, member)).status).toBe(403);
  });

  it('rejects a duplicate code, a bad code and an unknown fallback', async () => {
    await createLocale('en');
    expect((await createLocale('en')).status).toBe(409);
    expect((await createLocale('EN')).status).toBe(400);
    expect((await createLocale('de', 'missing')).status).toBe(400);
  });

  it('rejects a fallback that makes a cycle', async () => {
    await createLocale('en');
    await createLocale('sv-SE', 'en');
    await createLocale('sv-FI', 'sv-SE');

    expect((await call('PATCH', `${base}/en`, { fallback_code: 'en' })).status).toBe(400);
    expect((await call('PATCH', `${base}/en`, { fallback_code: 'sv-FI' })).status).toBe(400);
    expect((await call('PATCH', `${base}/sv-FI`, { fallback_code: 'en' })).status).toBe(200);
  });

  it('refuses to delete a locale that is in use', async () => {
    await createLocale('en');
    await createLocale('sv-SE', 'en');
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'web',
      label: 'Web',
      locale_codes: ['sv-SE'],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: new Date()
    });

    expect((await call('DELETE', `${base}/en`)).status).toBe(409); // a fallback
    expect((await call('DELETE', `${base}/sv-SE`)).status).toBe(409); // a channel
  });
});

import { randomUUID } from 'node:crypto';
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
const workspace = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let recordId: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

/** Without signing in. */
const publicGet = (path: string) => app.request(`/api/public/passport/default/${path}`);

const create = async (path: string, body: object) => {
  const response = await call('POST', `${workspace}/${path}`, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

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
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  admin = login.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  });

  const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
  const attribute = (code: string) =>
    create('attributes', { code, label: code, type: 'text', config: {}, group_ids: [group] });
  const origin = await attribute('origin');
  const secret = await attribute('secret');
  await call('POST', `${workspace}/entity-types`, { code: 'product', label: 'Product' });
  const type = await db.entities.getEntityTypeByCode('default', 'product');
  await db.entities.setEntityTypeGroups('default', type!.id, [group]);
  recordId = (
    (await (await call('POST', `${workspace}/entities`, { entity_type_id: type!.id })).json()) as {
      id: string;
    }
  ).id;
  for (const [attributeId, value] of [
    [origin, 'Sweden <b>'],
    [secret, 'internal only']
  ]) {
    const set = await call('PUT', `${workspace}/entities/${recordId}/values/${attributeId}/*/*`, {
      value
    });
    expect(set.status).toBe(200);
  }
  const created = await call('POST', `${workspace}/channels`, {
    code: 'dpp',
    label: 'Product passport',
    locale_codes: ['en'],
    attribute_mappings: [{ attribute_id: origin, target_field: 'country_of_origin' }]
  });
  expect(created.status, await created.clone().text()).toBe(201);
});

afterEach(() => db.core.close());

const settings = (body: { enabled: boolean; public: boolean }) =>
  call('PUT', `${workspace}/channels/dpp/passport`, body);

describe('passport settings', () => {
  it('are off for a channel until turned on, and a passport that is off is not public', async () => {
    const before = await call('GET', `${workspace}/channels/dpp/passport`);
    expect(await before.json()).toEqual({ channel: 'dpp', enabled: false, public: false });

    const off = await settings({ enabled: false, public: true });
    expect(await off.json()).toEqual({ channel: 'dpp', enabled: false, public: false });

    const on = await settings({ enabled: true, public: true });
    expect(await on.json()).toEqual({ channel: 'dpp', enabled: true, public: true });
    expect(await (await call('GET', `${workspace}/channels/dpp/passport`)).json()).toMatchObject({
      enabled: true,
      public: true
    });
  });

  it('are refused without the right to edit the model, and for an unknown channel', async () => {
    expect(
      (
        await call('PUT', `${workspace}/channels/missing/passport`, {
          enabled: true,
          public: false
        })
      ).status
    ).toBe(404);
    const response = await app.request(`/api${workspace}/channels/dpp/passport`);
    expect(response.status).toBe(401);
  });
});

describe('public passport', () => {
  it('is served to anyone, only with the attributes the channel maps', async () => {
    await settings({ enabled: true, public: true });
    const response = await publicGet(`dpp/${recordId}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({
      record: recordId,
      channel: 'dpp',
      locale: 'en',
      data: { country_of_origin: 'Sweden <b>' }
    });
  });

  it('is also a page that escapes what it shows', async () => {
    await settings({ enabled: true, public: true });
    const response = await publicGet(`dpp/${recordId}/page`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Sweden &lt;b&gt;');
    expect(html).not.toContain('Sweden <b>');
    expect(html).not.toContain('internal only');
  });

  it('is not found when it is not public, turned off, or the record or locale is unknown', async () => {
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
    await settings({ enabled: true, public: false });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
    await settings({ enabled: true, public: true });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(200);
    expect((await publicGet(`dpp/${randomUUID()}`)).status).toBe(404);
    expect((await publicGet(`dpp/${recordId}?locale=sv`)).status).toBe(404);
    expect((await publicGet(`other/${recordId}`)).status).toBe(404);
    await settings({ enabled: false, public: false });
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
  });

  it('is not served for an archived record', async () => {
    await settings({ enabled: true, public: true });
    const entity = (await db.entities.getEntity('default', recordId))!;
    await db.entities.updateEntity({ ...entity, status: 'archived' } as never);
    expect((await publicGet(`dpp/${recordId}`)).status).toBe(404);
  });
});

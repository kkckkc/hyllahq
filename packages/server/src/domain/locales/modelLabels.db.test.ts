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
const base = '/workspaces/default';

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
  call('POST', `${base}/locales`, { code, label: code, fallback_code }, cookie);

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

/** A request that has to succeed; returns the body. */
const send = async <T = { id: string }>(
  method: string,
  path: string,
  body?: unknown,
  cookie = admin
) => {
  const response = await call(method, path, body, cookie);
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
};

type Named = { id: string; label: string; labels: Record<string, string> };

const speak = (ui_language: string, format_locale: string, cookie: string) =>
  send('PATCH', '/auth/me/preferences', { ui_language, format_locale, time_zone: 'UTC' }, cookie);

describe('names of the data model by locale', () => {
  beforeEach(async () => {
    for (const code of ['en', 'sv-SE']) expect((await createLocale(code)).status).toBe(201);
  });

  const types = `${base}/entity-types`;
  const createType = (extra: object = {}) =>
    send<Named>('POST', types, {
      code: 'product',
      label: 'Product',
      labels: { 'sv-SE': 'Produkt' },
      ...extra
    });

  it('returns every name, with the one in the model language', async () => {
    const type = await createType();
    expect(type).toMatchObject({
      label: 'Product',
      labels: { en: 'Product', 'sv-SE': 'Produkt' }
    });

    // Callers that do not know of translations leave them alone
    const renamed = await send<Named>('PATCH', `${types}/${type.id}`, { label: 'Article' });
    expect(renamed.labels).toEqual({ en: 'Article', 'sv-SE': 'Produkt' });
    // Blank ones are dropped, and what was read can be sent back
    const cleared = await send<Named>('PATCH', `${types}/${type.id}`, {
      labels: { en: 'Article', 'sv-SE': ' ' }
    });
    expect(cleared.labels).toEqual({ en: 'Article' });
  });

  it('takes translations of all four, and refuses unknown locales', async () => {
    const type = await createType();
    const names = { label: 'Basics', labels: { 'sv-SE': 'Grunder' } };
    const paths: [string, object][] = [
      [`${types}/${type.id}/families`, { code: 'basics', ...names }],
      [`${base}/attribute-groups`, { code: 'basics', ...names }],
      [`${base}/attributes`, { code: 'basics', type: 'text', config: {}, ...names }]
    ];
    for (const [path, body] of paths) {
      const refused = await call('POST', path, { ...body, labels: { de: 'Grundlagen' } });
      expect(refused.status, path).toBe(400);
      expect((await send<Named>('POST', path, body)).labels, path).toEqual({
        en: 'Basics',
        'sv-SE': 'Grunder'
      });
    }
    const other = await call('PATCH', `${types}/${type.id}`, { labels: { en: 'Something else' } });
    expect(other.status).toBe(400);
  });

  it('swaps the names when another model language is chosen, which stays on', async () => {
    const type = await createType();
    const locale = (code: string) => `${base}/locales/${code}`;
    expect((await call('PATCH', locale('en'), { enabled: false })).status).toBe(400);
    expect((await call('DELETE', locale('en'))).status).toBe(409);

    await send('PATCH', locale('sv-SE'), { is_model_language: true });
    const read = () => send<Named>('GET', `${types}/${type.id}`);
    expect(await read()).toMatchObject({
      label: 'Produkt',
      labels: { en: 'Product', 'sv-SE': 'Produkt' }
    });

    // A deleted language takes its names along
    expect((await call('DELETE', locale('en'))).ok).toBe(true);
    expect((await read()).labels).toEqual({ 'sv-SE': 'Produkt' });
  });

  it('names things in responses for the reader, and in the model language for systems', async () => {
    const type = await createType();
    const attribute = await send<Named>('POST', `${base}/attributes`, {
      code: 'colour',
      label: 'Colour',
      labels: { 'sv-SE': 'Färg' },
      type: 'text',
      config: {}
    });
    const group = await send('POST', `${base}/attribute-groups`, { code: 'g', label: 'G' });
    await send('PATCH', `${base}/attributes/${attribute.id}`, { group_ids: [group.id] });
    await send('PATCH', `${types}/${type.id}`, { base_group_ids: [group.id] });
    await send('POST', `${base}/entities`, { entity_type_id: type.id });
    await speak('sv', 'sv-SE', admin);
    await speak('en', 'en-GB', member);
    const { token } = await send<{ token: string }>('POST', '/auth/tokens', {
      workspace: 'default',
      name: 'erp',
      capabilities: ['workspace.view', 'data.view']
    });

    const list = `${base}/entities/search?entity_type_id=${type.id}`;
    const familyOf = (body: { items: { family_label: string }[] }) => body.items[0]?.family_label;
    expect(familyOf(await send('GET', list))).toBe('Produkt');
    expect(familyOf(await send('GET', list, undefined, member))).toBe('Product');
    const asSystem = await app.request(`/api${list}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(asSystem.status).toBe(200);
    expect(familyOf((await asSystem.json()) as never)).toBe('Product');

    // Searching finds a name in any language
    const found = await send<Named[]>('GET', `${base}/attributes?q=f%C3%A4rg`);
    expect(found.map(({ id }) => id)).toEqual([attribute.id]);
  });
});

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
let cookie: string;
let model: string;
let size: string;
let name: string;
let sku: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const attribute = async (body: Record<string, unknown>) =>
  ((await (await call('POST', `${base}/attributes`, body)).json()) as { id: string }).id;

const path = (entity: string, attributeId: string, locale = '*', channel = '*') =>
  `${base}/entities/${entity}/values/${attributeId}/${locale}/${channel}`;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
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
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');

  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: fallback,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    syndication_level: null,
    created_at: now
  });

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
  const entity = async (parent: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  model = await entity(null);
  size = await entity(model);

  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true,
    scopable: true
  });
  sku = await attribute({ code: 'sku', label: 'SKU', type: 'text', config: {} });
});

afterEach(() => db.core.close());

describe('values API', () => {
  it('stores the locale and channel flags of an attribute', async () => {
    const list = await (await call('GET', `${base}/attributes`)).json();
    expect(list).toMatchObject([
      { code: 'name', localizable: true, scopable: true },
      { code: 'sku', localizable: false, scopable: false }
    ]);
  });

  it('writes and reads values by attribute, locale and channel', async () => {
    expect((await call('PUT', path(model, name, 'en'), { value: 'Chair' })).status).toBe(200);
    await call('PUT', path(model, name, 'sv-SE'), { value: 'Stol' });
    await call('PUT', path(model, name, 'sv-SE', 'web'), { value: 'Stol på nätet' });

    const get = async (locale: string, channel: string) =>
      (await call('GET', path(size, name, locale, channel))).json();

    // The variant inherits from its parent, falling back from sv-SE to en
    expect(await get('sv-SE', 'web')).toMatchObject({
      value: 'Stol på nätet',
      from: { entity_id: model, locale: 'sv-SE', channel: 'web', source: 'ui' }
    });
    expect(await get('sv-SE', '*')).toMatchObject({ value: 'Stol' });
    expect(await get('en', 'web')).toMatchObject({ value: 'Chair' });

    const list = await (
      await call('GET', `${base}/entities/${size}/values?locale=sv-SE&channel=*`)
    ).json();
    expect(list).toMatchObject([{ attribute_id: name, value: 'Stol' }]);

    const candidates = await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json();
    expect(candidates).toHaveLength(3);
    expect(candidates).toContainEqual(
      expect.objectContaining({ locale: 'sv-SE', channel: 'web', value: 'Stol på nätet' })
    );
  });

  it('addresses values that are not scoped with * and never null', async () => {
    await call('PUT', path(model, name), { value: 'Unscoped' });
    expect(await (await call('GET', path(model, name, 'sv-SE', 'web'))).json()).toMatchObject({
      value: 'Unscoped',
      from: { locale: '*', channel: '*' }
    });
    expect((await call('PUT', path(model, name, 'null', '*'), { value: 'x' })).status).toBe(400);
  });

  it('refuses scopes the attribute does not declare, and unknown ones', async () => {
    const wrongLocale = await call('PUT', path(model, sku, 'en'), { value: 'x' });
    expect(wrongLocale.status).toBe(400);
    expect(await wrongLocale.json()).toMatchObject({ message: expect.stringMatching(/locale/) });
    expect((await call('PUT', path(model, sku, '*', 'web'), { value: 'x' })).status).toBe(400);
    expect((await call('PUT', path(model, name, 'de'), { value: 'x' })).status).toBe(400);
    expect((await call('PUT', path(model, sku), { value: 'ok' })).status).toBe(200);
  });

  it('removes a value and falls back to what is left', async () => {
    await call('PUT', path(model, name, 'en'), { value: 'Chair' });
    await call('PUT', path(model, name, 'sv-SE'), { value: 'Stol' });
    expect((await call('DELETE', path(model, name, 'sv-SE'))).status).toBe(200);
    expect(await (await call('GET', path(model, name, 'sv-SE'))).json()).toMatchObject({
      value: 'Chair'
    });
    expect((await call('DELETE', path(model, name, 'sv-SE'))).status).toBe(404);
  });

  it('locks the flags once the attribute has values', async () => {
    await call('PUT', path(model, name, 'en'), { value: 'Chair' });
    const change = await call('PATCH', `${base}/attributes/${name}`, { localizable: false });
    expect(change.status).toBe(400);
    // Attributes without values can still change
    const free = await call('PATCH', `${base}/attributes/${sku}`, { scopable: true });
    expect(free.status).toBe(200);
    expect(await free.json()).toMatchObject({ scopable: true });
  });
});

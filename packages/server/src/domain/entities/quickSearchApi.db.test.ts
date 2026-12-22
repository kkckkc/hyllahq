import { randomUUID } from 'node:crypto';
import type { QuickSearchItem } from '@hyllahq/api-types/entitiesContract';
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

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let attributes: Record<'name' | 'sku' | 'secret', string>;
let groups: Record<'open' | 'closed', string>;
/** In the shop catalog, with a variant. */
let jacket: string;
let variant: string;
/** In no catalog, of another type. */
let tent: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect([200, 201], `${method} ${path} ${await response.clone().text()}`).toContain(
    response.status
  );
  return (await response.json()) as T;
};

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

const userWith = async (
  username: string,
  grant: { catalogs?: string[]; locales?: string[]; attribute_groups?: string[] }
) => {
  const now = new Date();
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
  await db.workspaces.setMemberGrants(
    'default',
    user.id,
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [], ...grant }],
    now
  );
  return login(username);
};

const put = (entity: string, attribute: string, value: unknown, locale = '*') =>
  send('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`, { value });

const quickSearch = async (q: string, cookie = admin, limit?: number) => {
  const query = new URLSearchParams({ q, ...(limit ? { limit: String(limit) } : {}) });
  const response = await call('GET', `${base}/search?${query}`, undefined, cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as { items: QuickSearchItem[]; more: boolean };
};

const ids = async (q: string, cookie = admin) =>
  (await quickSearch(q, cookie)).items.map(item => item.id);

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
  for (const code of ['en', 'sv-SE']) {
    await send('POST', `${base}/locales`, { code, label: code });
  }
  await send('POST', `${base}/catalogs`, { code: 'shop', label: 'Shop' });
  const group = async (code: string) =>
    (await send('POST', `${base}/attribute-groups`, { code, label: code })).id;
  groups = { open: await group('open'), closed: await group('closed') };
  const type = (code: string, label: string) =>
    send<{ id: string; default_family_id: string }>('POST', `${base}/entity-types`, {
      code,
      label,
      base_group_ids: [groups.open, groups.closed],
      identifier_types: [
        { code: 'erp', label: 'ERP', format: 'text' },
        { code: 'gtin', label: 'GTIN', format: 'text' }
      ]
    });
  const clothing = await type('clothing', 'Clothing');
  const gear = await type('gear', 'Gear');
  const attribute = async (
    code: string,
    label: string,
    groupId: string,
    extra: Record<string, unknown> = {}
  ) =>
    (
      await send('POST', `${base}/attributes`, {
        code,
        label,
        type: 'text',
        group_ids: [groupId],
        config: {},
        ...extra
      })
    ).id;
  attributes = {
    name: await attribute('name', 'Name', groups.open, {
      localizable: true,
      key_attribute: true
    }),
    sku: await attribute('sku', 'SKU', groups.open, { overridable: true }),
    secret: await attribute('secret', 'Cost note', groups.closed)
  };
  const colour = await attribute('colour', 'Colour', groups.open);
  const definition = await send(
    'POST',
    `${base}/families/${clothing.default_family_id}/variant-definitions`,
    { code: 'colour', label: 'Colour', levels: [{ axes: [colour], attributes: [] }] }
  );
  const create = async (body: Record<string, unknown>) =>
    (await send('POST', `${base}/entities`, body)).id;
  jacket = await create({
    entity_type_id: clothing.id,
    variant_definition_id: definition.id,
    catalog_codes: ['shop']
  });
  variant = await create({
    entity_type_id: clothing.id,
    parent_id: jacket,
    axis_values: { [colour]: 'Red' }
  });
  tent = await create({ entity_type_id: gear.id });
  await put(jacket, attributes.name, 'Shell jacket', 'en');
  await put(jacket, attributes.name, 'Skaljacka', 'sv-SE');
  await put(variant, attributes.sku, 'NV-JK-1042-RED');
  await put(tent, attributes.name, 'Jacket tent', 'en');
  await put(tent, attributes.secret, 'margin-zebra');
  await send('POST', `${base}/entities/${variant}/identifiers`, {
    system: 'gtin',
    identifier: '7310000010425'
  });
});

afterEach(async () => {
  await db.core.close();
});

describe('quick search', () => {
  it('finds a variant by a value and by an external identifier', async () => {
    const [bySku] = (await quickSearch('jk-1042')).items;
    expect(bySku).toEqual({
      id: variant,
      root_id: jacket,
      entity_type_id: expect.any(String),
      entity_type_label: 'Clothing',
      title: 'Shell jacket',
      variant: true,
      match: { kind: 'value', label: 'SKU', text: 'NV-JK-1042-RED' }
    });
    const [byGtin] = (await quickSearch('7310000010425')).items;
    expect(byGtin).toMatchObject({
      id: variant,
      match: { kind: 'identifier', label: 'gtin', text: '7310000010425' }
    });
  });

  it('searches every locale and record type, and the exact id', async () => {
    expect((await quickSearch('skaljac')).items[0]).toMatchObject({
      id: jacket,
      match: { kind: 'value', label: 'Name', locale: 'sv-SE' }
    });
    expect(await ids('jacket')).toEqual(expect.arrayContaining([jacket, tent]));
    expect(await ids(variant)).toEqual([variant]);
  });

  it('puts exact matches first, then prefixes, and each record once', async () => {
    // A prefix of the tent's name, inside the jacket's
    expect(await ids('jacket')).toEqual([tent, jacket]);
    await put(jacket, attributes.sku, 'jacket');
    expect(await ids('jacket')).toEqual([jacket, tent]);
  });

  it('says when there is more than asked for', async () => {
    const page = await quickSearch('jacket', admin, 1);
    expect(page.items).toHaveLength(1);
    expect(page.more).toBe(true);
    expect((await quickSearch('jacket')).more).toBe(false);
  });

  it('reads search syntax and wildcards as text', async () => {
    expect(await ids('"jacket" OR')).toEqual([]);
    expect(await ids('%%%')).toEqual([]);
  });

  it('refuses a search shorter than three characters', async () => {
    const response = await call('GET', `${base}/search?q=%20ja%20`);
    expect(response.status).toBe(400);
  });

  it('shortens a long text around the match', async () => {
    await put(tent, attributes.secret, `${'a'.repeat(300)} needle ${'b'.repeat(300)}`);
    const { text } = (await quickSearch('needle')).items[0]!.match;
    expect(text).toContain('needle');
    expect(text.length).toBeLessThanOrEqual(200);
  });

  it('keeps to the records of a catalog grant, variants included', async () => {
    const cookie = await userWith('shopper', { catalogs: ['shop'] });
    expect(await ids('jacket', cookie)).toEqual([jacket]);
    expect(await ids('jk-1042', cookie)).toEqual([variant]);
    expect(await ids('7310000010425', cookie)).toEqual([variant]);
    expect(await ids('margin-zebra', cookie)).toEqual([]);
    expect(await ids(tent, cookie)).toEqual([]);
  });

  it('does not match or title with a locale out of reach', async () => {
    const cookie = await userWith('swede', { locales: ['sv-SE'] });
    expect(await ids('shell', cookie)).toEqual([]);
    expect((await quickSearch('jk-1042', cookie)).items[0]!.title).toBe('Skaljacka');
  });

  it('does not match an attribute group out of reach', async () => {
    const cookie = await userWith('limited', { attribute_groups: [groups.open] });
    expect(await ids('margin-zebra')).toEqual([tent]);
    expect(await ids('margin-zebra', cookie)).toEqual([]);
  });
});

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
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let name: string;
let sku: string;
/** One record in Sweden, one in Norway. Both have a name in en and sv-SE. */
let swe: string;
let nor: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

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

type Held = { role: string; catalogs?: string[]; locales?: string[] };

const userWith = async (username: string, grants: Held[]) => {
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
    grants.map(grant => ({
      role_id: grant.role,
      catalogs: grant.catalogs ?? [],
      locales: grant.locales ?? [],
      attribute_groups: []
    })),
    now
  );
  return { id: user.id, cookie: await login(username) };
};

const path = (entity: string, attribute: string, locale: string, channel = '*', catalog = '*') =>
  `${base}/entities/${entity}/values/${attribute}/${locale}/${catalog}/${channel}`;

const make = async (catalog_codes: string[]) => {
  const response = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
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
  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en'],
    ['da-DK', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: fallback,
      enabled: true,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE', 'da-DK'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  const type = await call('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product'
  });
  typeId = ((await type.json()) as { id: string }).id;
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (
        await call('POST', `${base}/attributes`, {
          group_ids: [group],
          config: {},
          ...body
        })
      ).json()) as { id: string }
    ).id;
  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    localizable: true,
    scopable: true
  });
  sku = await attribute({ code: 'sku', label: 'SKU', type: 'text' });
  for (const code of ['sweden', 'norway']) {
    await call('POST', `${base}/catalogs`, { code, label: code });
  }
  swe = await make(['sweden']);
  nor = await make(['norway']);
  for (const [id, label] of [
    [swe, 'Chair'],
    [nor, 'Table']
  ]) {
    expect((await call('PUT', path(id!, name, 'en'), { value: label })).status).toBe(200);
    expect((await call('PUT', path(id!, name, 'sv-SE'), { value: `${label} sv` })).status).toBe(
      200
    );
    expect((await call('PUT', path(id!, sku, '*'), { value: `sku-${label}` })).status).toBe(200);
  }
});

afterEach(() => db.core.close());

describe('roles limited to locales', () => {
  it('edits values at its locales only', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const put = (locale: string, value = 'x') =>
      call('PUT', path(swe, name, locale), { value }, cookie);

    expect((await put('sv-SE', 'Stol')).status).toBe(200);
    expect((await put('da-DK')).status).toBe(403);
    expect((await put('en')).status).toBe(403);
    expect((await call('DELETE', path(swe, name, 'en'), undefined, cookie)).status).toBe(403);
    expect((await call('DELETE', path(swe, name, 'sv-SE'), undefined, cookie)).status).toBe(200);
  });

  it('reads values at its locales and locale-independent ones, not the others', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const get = (locale: string, attribute = name) =>
      call('GET', path(swe, attribute, locale), undefined, cookie);

    expect((await get('sv-SE')).status).toBe(200);
    expect((await get('en')).status).toBe(403);
    expect((await get('*', sku)).status).toBe(200);
    const list = (locale: string) =>
      call('GET', `${base}/entities/${swe}/values?locale=${locale}&channel=*`, undefined, cookie);
    expect((await list('sv-SE')).status).toBe(200);
    expect((await list('en')).status).toBe(403);
  });

  it('keeps locale-independent values read-only, and records unchanged', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    expect((await call('PUT', path(swe, sku, '*'), { value: 'new' }, cookie)).status).toBe(403);
    expect((await call('GET', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(200);
    expect(
      (await call('PATCH', `${base}/entities/${swe}`, { status: 'active' }, cookie)).status
    ).toBe(403);
    expect((await call('DELETE', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(403);
    const create = await call(
      'POST',
      `${base}/entities`,
      { entity_type_id: typeId, catalog_codes: ['sweden'] },
      cookie
    );
    expect(create.status).toBe(403);
  });

  it('lists only the candidates at its locales', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const response = await call(
      'GET',
      `${base}/entities/${swe}/value-candidates`,
      undefined,
      cookie
    );
    const locales = ((await response.json()) as { locale: string }[]).map(c => c.locale);
    expect(new Set(locales)).toEqual(new Set(['sv-SE', '*']));
  });

  it('combines with catalogs: both must match', async () => {
    const { cookie } = await userWith('sv-only', [
      { role: 'editor', catalogs: ['sweden'], locales: ['sv-SE'] }
    ]);
    const put = (entity: string, locale: string, catalog = 'sweden') =>
      call('PUT', path(entity, name, locale, '*', catalog), { value: 'x' }, cookie);

    expect((await put(swe, 'sv-SE')).status).toBe(200);
    // Norway shows the shared value too
    expect((await put(swe, 'sv-SE', '*')).status).toBe(403);
    expect((await put(swe, 'en')).status).toBe(403);
    // The other catalog is out of sight altogether
    expect((await put(nor, 'sv-SE')).status).toBe(404);
  });

  it('does not mix the limits of different grants', async () => {
    const { cookie } = await userWith('mixed', [
      { role: 'editor', catalogs: ['sweden'] },
      { role: 'viewer', locales: ['sv-SE'] }
    ]);
    const put = (entity: string, locale: string, catalog = '*') =>
      call('PUT', path(entity, name, locale, '*', catalog), { value: 'x' }, cookie);

    // All locales in Sweden, from the first grant
    expect((await put(swe, 'en', 'sweden')).status).toBe(200);
    // Norway can be seen at sv-SE, but a viewer cannot change it
    expect((await put(nor, 'sv-SE')).status).toBe(403);
    expect((await call('GET', path(nor, name, 'sv-SE'), undefined, cookie)).status).toBe(200);
    expect((await call('GET', path(nor, name, 'en'), undefined, cookie)).status).toBe(403);
  });

  it('leaves values at other locales out of search', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const search = async (q: string) =>
      (await (
        await call(
          'GET',
          `${base}/entities/search?entity_type_id=${typeId}&q=${encodeURIComponent(q)}&limit=50&offset=0`,
          undefined,
          cookie
        )
      ).json()) as { items: { entity: { id: string }; title: string }[] };

    expect((await search('Chair sv')).items.map(item => item.entity.id)).toEqual([swe]);
    expect((await search('Chair')).items.map(item => item.entity.id)).toEqual([swe]);
    const hits = await search('Chair');
    expect(hits.items[0]?.title).toBe('Chair sv');
    const outdated = await call(
      'GET',
      `${base}/entities/search?entity_type_id=${typeId}&outdated_locale=en&limit=50&offset=0`,
      undefined,
      cookie
    );
    expect(outdated.status).toBe(403);
  });

  it('leaves value changes at other locales out of the history', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const versions = (await (
      await call('GET', `${base}/entities/${swe}/history`, undefined, cookie)
    ).json()) as { items: { sequence: number }[] };
    const changes = [];
    for (const { sequence } of versions.items) {
      const response = await call(
        'GET',
        `${base}/entities/${swe}/history/${sequence}`,
        undefined,
        cookie
      );
      changes.push(...((await response.json()) as { changes: { target_key: string }[] }).changes);
    }
    const locales = changes.map(change => change.target_key.split('|')[1]);
    expect(locales).toContain('sv-SE');
    expect(locales).not.toContain('en');
  });

  it('refuses to export a locale out of reach', async () => {
    const { cookie } = await userWith('translator', [{ role: 'editor', locales: ['sv-SE'] }]);
    const exportAt = (locale: string) =>
      call('GET', `${base}/channels/web/export?locale=${locale}`, undefined, cookie);
    expect((await exportAt('sv-SE')).status).toBe(200);
    expect((await exportAt('en')).status).toBe(403);
  });
});

describe('giving members locale limited roles', () => {
  const set = (id: string, body: unknown) => call('PUT', `${base}/members/${id}`, body);

  it('shows the limit, and logs it', async () => {
    const { id } = await userWith('someone', [{ role: 'viewer' }]);
    const response = await set(id, {
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', catalogs: ['sweden'], locales: ['sv-SE'] }]
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', catalogs: ['sweden'], locales: ['sv-SE'] }]
    });

    const events = (await (await call('GET', `${base}/audit?kind=member`)).json()) as {
      items: { new_value: { grants: { role: string; locales: string[] }[] } }[];
    };
    expect(events.items[0]?.new_value.grants).toContainEqual(
      expect.objectContaining({ role: 'editor', locales: ['sv-SE'] })
    );
  });

  it('logs a change that only changes the locales', async () => {
    const { id } = await userWith('someone', []);
    await set(id, { scoped_roles: [{ role: 'editor', locales: ['sv-SE'] }] });
    await set(id, { scoped_roles: [{ role: 'editor', locales: ['da-DK'] }] });
    const events = (await (await call('GET', `${base}/audit?kind=member`)).json()) as {
      items: unknown[];
    };
    expect(events.items).toHaveLength(2);
  });

  it('refuses an unknown locale, an empty limit and a role that cannot be limited', async () => {
    const { id } = await userWith('someone', [{ role: 'viewer' }]);
    expect(
      (
        await set(id, {
          scoped_roles: [{ role: 'editor', locales: ['xx-XX'] }]
        })
      ).status
    ).toBe(400);
    expect((await set(id, { scoped_roles: [{ role: 'editor' }] })).status).toBe(400);
    expect(
      (
        await set(id, {
          scoped_roles: [{ role: 'workspace_admin', locales: ['sv-SE'] }]
        })
      ).status
    ).toBe(400);
  });

  it('does not count a locale limited manager as the last manager', async () => {
    const { id } = await userWith('manager', [{ role: 'workspace_admin' }]);
    const response = await set(id, {
      scoped_roles: [{ role: 'editor', locales: ['sv-SE'] }]
    });
    expect(response.status).toBe(409);
  });

  it('keeps a locale from being deleted while a grant uses it', async () => {
    const { id } = await userWith('someone', []);
    await set(id, { scoped_roles: [{ role: 'editor', locales: ['da-DK'] }] });
    expect((await call('DELETE', `${base}/locales/da-DK`)).status).toBe(409);
  });
});

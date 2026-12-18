import { randomUUID } from 'node:crypto';
import type { Signal } from '@hyllahq/api-types/signalsContract';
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
let familyId: string;
let product: string;

type Json = Record<string, unknown> & { id: string };

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T = Json>(method: string, path: string, body?: unknown, cookie = admin) => {
  const response = await call(method, path, body, cookie);
  expect(response.status, await response.clone().text()).toBeLessThan(300);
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
  grants: { role: string; catalogs?: string[]; locales?: string[] }[]
) => {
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
    grants.map(({ role, catalogs = [], locales = [] }) => ({
      role_id: role,
      catalogs,
      locales,
      attribute_groups: []
    })),
    now
  );
  return login(username);
};

const entity = async (parentId: string | null = null) => {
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

const signal = (overrides: Record<string, unknown> = {}) => ({
  entity_id: product,
  date: '2026-03-01',
  kind: 'rating',
  value: 4.5,
  ...overrides
});

const report = (signals: unknown[], cookie = admin, channel = 'web') =>
  call('POST', `${base}/channels/${channel}/signals`, { signals }, cookie);

const history = (query = '', cookie = admin, id = product) =>
  ok<{ items: Signal[]; total: number }>(
    'GET',
    `${base}/entities/${id}/signals${query}`,
    undefined,
    cookie
  );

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
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: null,
      enabled: true,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  typeId = randomUUID();
  familyId = randomUUID();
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
  product = await entity();
  await db.externalIdentifiers.add({
    workspace_id: 'default',
    system: 'gtin',
    id: '7350000000000',
    entity_id: product,
    created_at: now
  });
});

afterEach(() => db.core.close());

describe('channel signals', () => {
  it('matches by id or external identifier and reports what matches no record', async () => {
    const identifier = { system: 'gtin', id: '7350000000000' };
    const response = await report([
      signal(),
      signal({ entity_id: undefined, identifier, kind: 'listing_status', value: 'live' }),
      signal({ entity_id: 'nothing' }),
      signal({ entity_id: undefined, identifier: { system: 'gtin', id: '1' } })
    ]);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      stored: 2,
      unmatched: [
        { index: 2, entity_id: 'nothing' },
        { index: 3, identifier: { system: 'gtin', id: '1' } }
      ]
    });
    expect((await history()).items).toMatchObject([
      { entity_id: product, channel: 'web', locale: '', kind: 'listing_status', value: 'live' },
      { entity_id: product, channel: 'web', locale: '', kind: 'rating', value: 4.5 }
    ]);
  });

  it('keeps one value per date, so a feed can be sent again', async () => {
    await report([signal({ value: 1 })]);
    await report([signal({ value: 2 }), signal({ date: '2026-03-02', value: 3 })]);

    const { items, total } = await history();
    expect(total).toBe(2);
    expect(items.map(item => [item.date, item.value])).toEqual([
      ['2026-03-02', 3],
      ['2026-03-01', 2]
    ]);
  });

  it('refuses the whole request for a value, date or locale that is not valid', async () => {
    for (const invalid of [
      { value: 6 },
      { value: 'live' },
      { kind: 'search_rank', value: 0 },
      { kind: 'listing_status', value: 'gone' },
      { kind: 'sales', value: 1 },
      { date: '2026-02-30' },
      { locale: 'de-DE' },
      { identifier: { system: 'gtin', id: '7350000000000' } }
    ]) {
      const response = await report([signal(), signal(invalid)]);
      expect(response.status, JSON.stringify(invalid)).toBe(400);
    }
    expect((await history()).total).toBe(0);
    expect((await report([signal()], admin, 'nothing')).status).toBe(404);
  });

  it('needs schema.edit to report and limits reading to what the user may view', async () => {
    await report([
      signal(),
      signal({ locale: 'en', value: 4 }),
      signal({ locale: 'sv-SE', value: 3 })
    ]);
    const editor = await userWith('editor', [{ role: 'editor' }]);
    expect((await report([signal()], editor)).status).toBe(403);
    expect((await history('', editor)).total).toBe(3);
    expect((await history('?locale=', editor)).items.map(item => item.value)).toEqual([4.5]);

    const swedish = await userWith('swedish', [{ role: 'viewer', locales: ['sv-SE'] }]);
    expect((await history('', swedish)).items.map(item => item.locale)).toEqual(['', 'sv-SE']);
    expect((await history('?locale=en', swedish)).total).toBe(0);

    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'outdoor',
      label: 'Outdoor',
      created_at: now
    });
    const outsider = await userWith('outsider', [{ role: 'viewer', catalogs: ['outdoor'] }]);
    const response = await call('GET', `${base}/entities/${product}/signals`, undefined, outsider);
    expect(response.status).toBe(404);
  });
});

const isoDaysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

describe('signal summary', () => {
  it('gives the latest value, the one before and the trend, for a record and its variants', async () => {
    const variant = await entity(product);
    await report([
      signal({ date: isoDaysAgo(3), value: 3 }),
      signal({ date: isoDaysAgo(1), value: 4 }),
      signal({ date: isoDaysAgo(40), value: 1 }),
      signal({ entity_id: variant, date: isoDaysAgo(2), kind: 'listing_status', value: 'live' })
    ]);

    const { items } = await ok<{ items: Record<string, unknown>[] }>(
      'GET',
      `${base}/entities/${product}/signals/summary`
    );
    expect(items).toMatchObject([
      {
        entity_id: product,
        channel: 'web',
        kind: 'rating',
        latest: { date: isoDaysAgo(1), value: 4 },
        previous: { date: isoDaysAgo(3), value: 3 },
        series: [
          { date: isoDaysAgo(3), value: 3 },
          { date: isoDaysAgo(1), value: 4 }
        ]
      },
      {
        entity_id: variant,
        kind: 'listing_status',
        latest: { value: 'live' },
        previous: null
      }
    ]);
    const wider = await ok<{ items: { series: unknown[] }[] }>(
      'GET',
      `${base}/entities/${product}/signals/summary?days=60`
    );
    expect(wider.items[0]!.series).toHaveLength(3);
  });

  it('leaves out locales the user may not read', async () => {
    await report([
      signal(),
      signal({ locale: 'en', value: 4 }),
      signal({ locale: 'sv-SE', value: 3 })
    ]);
    const swedish = await userWith('swedish', [{ role: 'viewer', locales: ['sv-SE'] }]);
    const { items } = await ok<{ items: { locale: string }[] }>(
      'GET',
      `${base}/entities/${product}/signals/summary?days=365`,
      undefined,
      swedish
    );
    expect(items.map(item => item.locale)).toEqual(['', 'sv-SE']);
  });
});

describe('record search by signals', () => {
  type Found = { items: { entity: { id: string }; signal?: number }[]; total: number };
  const search = async (query: string, cookie = admin) =>
    ok<Found>(
      'GET',
      `${base}/entities/search?entity_type_id=${typeId}&${query}`,
      undefined,
      cookie
    );
  const ids = (found: Found) => found.items.map(item => item.entity.id);

  let weak: string;
  let strong: string;
  let unrated: string;
  let weakVariant: string;

  beforeEach(async () => {
    weak = product;
    strong = await entity();
    unrated = await entity();
    weakVariant = await entity(strong);
    await report([
      signal({ entity_id: weak, date: isoDaysAgo(5), value: 5 }),
      signal({ entity_id: weak, date: isoDaysAgo(1), value: 2 }),
      signal({ entity_id: strong, value: 4.8, date: isoDaysAgo(1) }),
      signal({ entity_id: weakVariant, value: 3, date: isoDaysAgo(1) }),
      signal({
        entity_id: strong,
        kind: 'listing_status',
        value: 'suppressed',
        date: isoDaysAgo(1)
      })
    ]);
  });

  it('matches on the latest value, not an earlier one', async () => {
    const lowRated = await search('signal_channel=web&signal_kind=rating&signal_max=2.5');
    expect(ids(lowRated)).toEqual([weak]);
    expect(lowRated.total).toBe(1);
    const highRated = await search('signal_channel=web&signal_kind=rating&signal_min=4');
    expect(ids(highRated)).toEqual([strong]);
  });

  it('matches a record through a variant', async () => {
    const found = await search('signal_channel=web&signal_kind=rating&signal_max=3');
    expect(ids(found).sort()).toEqual([strong, weak].sort());
  });

  it('matches a listing status', async () => {
    const found = await search(
      'signal_channel=web&signal_kind=listing_status&signal_statuses[0]=suppressed'
    );
    expect(ids(found)).toEqual([strong]);
    expect(
      ids(await search('signal_channel=web&signal_kind=listing_status&signal_statuses[0]=live'))
    ).toEqual([]);
  });

  it('sorts by the worst latest value with records without one last', async () => {
    const ascending = await search('signal_channel=web&signal_kind=rating&signal_sort=asc');
    expect(ids(ascending)).toEqual([weak, strong, unrated]);
    expect(ascending.items.map(item => item.signal)).toEqual([2, 3, undefined]);
    expect(ids(await search('signal_channel=web&signal_kind=rating&signal_sort=desc'))).toEqual([
      strong,
      weak,
      unrated
    ]);
  });

  it('counts a higher search rank as the worse', async () => {
    await report([
      signal({ entity_id: weak, kind: 'search_rank', value: 40, date: isoDaysAgo(1) }),
      signal({ entity_id: strong, kind: 'search_rank', value: 3, date: isoDaysAgo(1) }),
      signal({ entity_id: weakVariant, kind: 'search_rank', value: 90, date: isoDaysAgo(1) })
    ]);
    const found = await search('signal_channel=web&signal_kind=search_rank&signal_sort=desc');
    expect(found.items.map(item => item.signal)).toEqual([90, 40, undefined]);
  });

  it('holds a user to the locales they may read', async () => {
    await report([signal({ entity_id: unrated, locale: 'sv-SE', value: 1, date: isoDaysAgo(1) })]);
    const english = await userWith('english', [{ role: 'viewer', locales: ['en'] }]);
    const query = 'signal_channel=web&signal_kind=rating&signal_max=1.5';
    expect(ids(await search(query, english))).toEqual([]);
    expect(ids(await search(query))).toEqual([unrated]);
    expect(
      (
        await call(
          'GET',
          `${base}/entities/search?entity_type_id=${typeId}&${query}&signal_locale=sv-SE`,
          undefined,
          english
        )
      ).status
    ).toBe(403);
  });
});

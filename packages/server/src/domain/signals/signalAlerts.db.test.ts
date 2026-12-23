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
  return { id: user.id, cookie: await login(username) };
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

const rulesPath = `${base}/channels/web/signal-alerts`;

type Rule = { id: string };

const addRule = (rule: Record<string, unknown>, cookie = admin) =>
  call('POST', rulesPath, { rule }, cookie);

const inbox = async (userId: string) =>
  (
    await db.notifications.listNotifications('default', userId, {
      unreadOnly: false,
      limit: 50,
      offset: 0
    })
  ).items.filter(item => item.kind === 'signal.alert');

const rating = (value: number, date: string, entity_id = product) => ({
  entity_id,
  date,
  kind: 'rating',
  value
});

describe('signal alerts', () => {
  it('tells once when a product crosses and again only after it has recovered', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await ok('POST', rulesPath, {
      rule: {
        kind: 'rating',
        locale: null,
        condition: { type: 'threshold', value: 4 },
        user_ids: [reader.id],
        enabled: true
      }
    });

    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(4.5, '2026-03-01')] });
    expect(await inbox(reader.id)).toHaveLength(0);

    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3.5, '2026-03-02')] });
    const [first] = await inbox(reader.id);
    expect(first).toMatchObject({ entity_id: product, release_channel: 'web' });

    // Still in the problem, on a new day and on the same day again
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3.2, '2026-03-03')] });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3.1, '2026-03-03')] });
    expect(await inbox(reader.id)).toHaveLength(1);

    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(4.4, '2026-03-04')] });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3.9, '2026-03-05')] });
    expect(await inbox(reader.id)).toHaveLength(2);
  });

  it('judges the latest day, so that a report of an older one changes nothing', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await addRule({
      kind: 'rating',
      locale: null,
      condition: { type: 'threshold', value: 4 },
      user_ids: [reader.id],
      enabled: true
    });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(4.5, '2026-03-05')] });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(2, '2026-03-01')] });
    expect(await inbox(reader.id)).toHaveLength(0);
  });

  it('worse is higher for search rank, and a listing status can be the problem', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await addRule({
      kind: 'search_rank',
      locale: 'sv-SE',
      condition: { type: 'threshold', value: 10 },
      user_ids: [reader.id],
      enabled: true
    });
    await addRule({
      kind: 'listing_status',
      locale: null,
      condition: { type: 'statuses', statuses: ['suppressed', 'missing'] },
      user_ids: [reader.id],
      enabled: true
    });
    await ok('POST', `${base}/channels/web/signals`, {
      signals: [
        { entity_id: product, date: '2026-03-01', kind: 'search_rank', value: 5, locale: 'sv-SE' },
        { entity_id: product, date: '2026-03-01', kind: 'search_rank', value: 50, locale: 'en' },
        { entity_id: product, date: '2026-03-01', kind: 'listing_status', value: 'live' }
      ]
    });
    expect(await inbox(reader.id)).toHaveLength(0);
    await ok('POST', `${base}/channels/web/signals`, {
      signals: [
        { entity_id: product, date: '2026-03-02', kind: 'search_rank', value: 12, locale: 'sv-SE' },
        { entity_id: product, date: '2026-03-02', kind: 'listing_status', value: 'suppressed' }
      ]
    });
    expect(await inbox(reader.id)).toHaveLength(2);
  });

  it('tells about a drop once until the value is back near what it was before', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await ok('POST', rulesPath, {
      rule: {
        kind: 'content_score',
        locale: null,
        condition: { type: 'drop_percent', percent: 20 },
        user_ids: [reader.id],
        enabled: true
      }
    });
    const report = async (value: number, day: number) => {
      await ok('POST', `${base}/channels/web/signals`, {
        signals: [{ entity_id: product, date: `2026-03-0${day}`, kind: 'content_score', value }]
      });
      return (await inbox(reader.id)).length;
    };
    expect(await report(100, 1)).toBe(0);
    expect(await report(75, 2)).toBe(1);
    expect((await inbox(reader.id))[0]?.params).toMatchObject({ previous: 100, value: 75 });
    // Neither staying low, on the same day or a new one, nor falling further
    expect(await report(75, 2)).toBe(1);
    expect(await report(75, 3)).toBe(1);
    expect(await report(50, 4)).toBe(1);
    // Better than the day before, but not back
    expect(await report(80, 5)).toBe(1);
    expect(await report(85, 6)).toBe(1);
    expect(await report(60, 7)).toBe(2);
    expect((await inbox(reader.id)).map(item => item.params)).toContainEqual(
      expect.objectContaining({ previous: 85, value: 60 })
    );
  });

  it('tells about a search rank that falls so many places', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await ok('POST', rulesPath, {
      rule: {
        kind: 'search_rank',
        locale: null,
        condition: { type: 'drop_places', places: 5 },
        user_ids: [reader.id],
        enabled: true
      }
    });
    const report = async (value: number, date: string) => {
      await ok('POST', `${base}/channels/web/signals`, {
        signals: [{ entity_id: product, date, kind: 'search_rank', value }]
      });
      return (await inbox(reader.id)).length;
    };
    expect(await report(3, '2026-03-01')).toBe(0);
    expect(await report(7, '2026-03-02')).toBe(0);
    expect(await report(12, '2026-03-03')).toBe(1);
  });

  it('measures against the previous value when an absolute rule is made relative', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    const rule = {
      kind: 'rating',
      locale: null,
      condition: { type: 'threshold', value: 4 },
      user_ids: [reader.id],
      enabled: true
    };
    const saved = await ok<Rule>('POST', rulesPath, { rule });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3, '2026-03-01')] });
    await ok('PUT', `${rulesPath}/${saved.id}`, {
      rule: { ...rule, condition: { type: 'drop_percent', percent: 20 } }
    });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(3, '2026-03-02')] });
    expect(await inbox(reader.id)).toHaveLength(1);
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(2, '2026-03-03')] });
    expect(await inbox(reader.id)).toHaveLength(2);
  });

  it('tells about many products at once in one notification', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await addRule({
      kind: 'rating',
      locale: null,
      condition: { type: 'threshold', value: 4 },
      user_ids: [reader.id],
      enabled: true
    });
    const products = await Promise.all(Array.from({ length: 7 }, () => entity()));
    await ok('POST', `${base}/channels/web/signals`, {
      signals: products.map(id => rating(2, '2026-03-01', id))
    });
    const items = await inbox(reader.id);
    expect(items).toHaveLength(1);
    expect(items[0]?.params).toMatchObject({ count: 7 });
  });

  it('does not tell paused rules, or those who cannot see the product', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'outdoor',
      label: 'Outdoor',
      created_at: now
    });
    const outsider = await userWith('outsider', [{ role: 'viewer', catalogs: ['outdoor'] }]);
    const paused = await ok<Rule>('POST', rulesPath, {
      rule: {
        kind: 'rating',
        locale: null,
        condition: { type: 'threshold', value: 4 },
        user_ids: [reader.id],
        enabled: false
      }
    });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(2, '2026-03-01')] });
    expect(await inbox(reader.id)).toHaveLength(0);

    await ok('PUT', `${rulesPath}/${paused.id}`, {
      rule: {
        kind: 'rating',
        locale: null,
        condition: { type: 'threshold', value: 4 },
        user_ids: [reader.id, outsider.id],
        enabled: true
      }
    });
    await ok('POST', `${base}/channels/web/signals`, { signals: [rating(2.5, '2026-03-02')] });
    expect(await inbox(reader.id)).toHaveLength(1);
    expect(await inbox(outsider.id)).toHaveLength(0);
  });

  it('is managed by those who may edit the schema, and checks what it is given', async () => {
    const reader = await userWith('reader', [{ role: 'viewer' }]);
    const rule = {
      kind: 'rating',
      locale: null,
      condition: { type: 'threshold', value: 4 },
      user_ids: [reader.id],
      enabled: true
    };
    expect((await addRule(rule, reader.cookie)).status).toBe(403);
    expect((await call('GET', rulesPath, undefined, reader.cookie)).status).toBe(403);
    expect(
      (await addRule({ ...rule, condition: { type: 'statuses', statuses: ['live'] } })).status
    ).toBe(400);
    for (const condition of [
      { type: 'drop_places', places: 5 },
      { type: 'drop_percent', percent: 0 },
      { type: 'drop_percent', percent: 101 }
    ]) {
      expect((await addRule({ ...rule, condition })).status).toBe(400);
    }
    expect((await addRule({ ...rule, locale: 'xx' })).status).toBe(400);
    expect((await addRule({ ...rule, user_ids: ['nobody'] })).status).toBe(400);

    const saved = await ok<Rule>('POST', rulesPath, { rule });
    expect(await ok<Rule[]>('GET', rulesPath)).toHaveLength(1);
    expect(
      (await call('PUT', `${rulesPath}/${saved.id}`, { rule: { ...rule, kind: 'search_rank' } }))
        .status
    ).toBe(400);
    await ok('DELETE', `${rulesPath}/${saved.id}`);
    expect(await ok<Rule[]>('GET', rulesPath)).toHaveLength(0);
  });
});

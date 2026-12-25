import { randomUUID } from 'node:crypto';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { markExpiredAssets } from '../assets/assetRightsJob';
import { createAdminUser } from '../auth/createAdminUser';
import { createReadinessEvaluator } from './readinessEvaluator';
import { everyDefaultAssetRole } from '../assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let group: string;
let name: string;
let product: string;
let other: string;

const send = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(method: string, path: string, body?: unknown) => {
  const response = await send(method, path, body);
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
};

const login = async (username: string) =>
  (await send('POST', '/auth/login', { username, password }, '')).headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

/** What the job server does after a change. */
const settle = async () => {
  const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 10 });
  while ((await evaluator.tick()) > 0);
};

const query = (readiness: string, locale: string, channel: string) =>
  `${base}/entities/search?entity_type_id=${typeId}&readiness=${readiness}` +
  `&readiness_channel=${channel}&readiness_locale=${locale}`;

const listed = async (readiness: 'ready' | 'not_ready', locale = 'en', channel = 'web') =>
  (
    await json<{ items: { entity: { id: string } }[] }>('GET', query(readiness, locale, channel))
  ).items.map(item => item.entity.id);

/** Which list a product is in once the job server has caught up. */
const stateOf = async (id: string, locale = 'en', channel = 'web') => {
  await settle();
  const [ready, blocked] = [
    await listed('ready', locale, channel),
    await listed('not_ready', locale, channel)
  ];
  if (ready.includes(id) && blocked.includes(id)) return 'both';
  return ready.includes(id) ? 'ready' : blocked.includes(id) ? 'not_ready' : 'neither';
};

const attribute = async (code: string, more: Record<string, unknown> = {}) =>
  (
    await json<{ id: string }>('POST', `${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [group],
      ...more
    })
  ).id;

const put = (entity: string, attributeId: string, value: string, locale = '*') =>
  json('PUT', `${base}/entities/${entity}/values/${attributeId}/${locale}/*/*`, { value });

const entity = async (parent: string | null = null) => {
  const id = randomUUID();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: (await db.entities.getDefaultFamily('default', typeId))!.id,
    parent_id: parent,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  return id;
};

const requireNames = () =>
  json('PUT', `${base}/entity-types/${typeId}/requirements`, {
    requirements: [{ channel: 'web', attribute_id: name }]
  });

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
  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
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
  await json('POST', `${base}/channels`, {
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE']
  });
  typeId = randomUUID();
  await db.entities.createEntityType({
    asset_roles: everyDefaultAssetRole(),
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    can_be_categorized: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: randomUUID(),
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  group = randomUUID();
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
  name = await attribute('name', { localizable: true });
  product = await entity();
  other = await entity();
  await db.readiness.markStale('default', {}, randomUUID(), now);
});

afterEach(() => db.core.close());

describe('the readiness filter', () => {
  it('follows values and requirements, and does not ask for a status', async () => {
    expect(await stateOf(product)).toBe('ready');
    await requireNames();
    expect(await stateOf(product)).toBe('not_ready');
    await put(product, name, 'Chair', 'en');
    expect(await stateOf(product)).toBe('ready');
    expect(await stateOf(other)).toBe('not_ready');
    // A value from a fallback locale only warns
    expect(await stateOf(product, 'sv-SE')).toBe('ready');
    await send('DELETE', `${base}/entities/${product}/values/${name}/en/*/*`);
    expect(await stateOf(product)).toBe('not_ready');
  });

  it('counts the variants the channel is sent, and follows its level', async () => {
    const variant = await entity(product);
    await requireNames();
    await put(variant, name, 'Chair, red', 'en');
    expect(await stateOf(product)).toBe('not_ready');
    await json('PATCH', `${base}/channels/web`, { syndication_level: 1 });
    expect(await stateOf(product)).toBe('ready');
    await json('DELETE', `${base}/entities/${variant}`);
    expect(await stateOf(product)).toBe('not_ready');
  });

  it('counts a broken value in the locale that falls back to it', async () => {
    await put(product, name, 'A chair with a long name', 'en');
    await json('PATCH', `${base}/attributes/${name}`, { config: { max_length: 5 } });
    expect(await stateOf(product, 'en')).toBe('not_ready');
    expect(await stateOf(product, 'sv-SE')).toBe('not_ready');
    await json('PATCH', `${base}/attributes/${name}`, { config: {} });
    expect(await stateOf(product, 'sv-SE')).toBe('ready');
  });

  it('follows another record that holds the same unique value', async () => {
    const sku = await attribute('sku');
    await put(product, sku, 'S-1');
    await put(other, sku, 'S-1');
    await json('PATCH', `${base}/attributes/${sku}`, { config: { unique: true } });
    expect([await stateOf(product), await stateOf(other)]).toEqual(['not_ready', 'not_ready']);
    await put(other, sku, 'S-2');
    expect([await stateOf(product), await stateOf(other)]).toEqual(['ready', 'ready']);
  });

  it('follows what the channel rejects', async () => {
    const reject = (rejections: unknown[]) =>
      json('POST', `${base}/channels/web/rejections`, { rejections });
    await reject([{ entity_id: product, locale: 'sv-SE', reason: 'No' }]);
    expect(await stateOf(product, 'sv-SE')).toBe('not_ready');
    expect(await stateOf(product, 'en')).toBe('ready');
    const [open] = await db.rejections.listRejections('default', [product]);
    await json('DELETE', `${base}/entities/${product}/rejections/${open!.id}`);
    expect(await stateOf(product, 'sv-SE')).toBe('ready');
  });

  it('lists a record outside the catalog of the channel as neither', async () => {
    await json('POST', `${base}/catalogs`, { code: 'shop', label: 'Shop' });
    await json('PATCH', `${base}/channels/web`, { catalog_code: 'shop' });
    expect(await stateOf(product)).toBe('neither');
    await json('POST', `${base}/entities/${product}/catalogs`, { catalog_code: 'shop' });
    expect(await stateOf(product)).toBe('ready');
    await json('DELETE', `${base}/entities/${product}/catalogs/shop`);
    expect(await stateOf(product)).toBe('neither');
  });

  it('follows the category a channel requires', async () => {
    await json('POST', `${base}/category-trees`, { code: 'menu', label: 'Menu', kind: 'channel' });
    const category = await json<{ id: string }>('POST', `${base}/category-trees/menu/categories`, {
      code: 'chairs',
      label: 'Chairs'
    });
    await json('PATCH', `${base}/channels/web`, {
      category_trees: [{ tree_code: 'menu', role: 'navigation' }],
      requires_category: true
    });
    expect(await stateOf(product)).toBe('not_ready');
    await json('POST', `${base}/entities/${product}/categories`, { category_id: category.id });
    expect(await stateOf(product)).toBe('ready');
    await json('DELETE', `${base}/entities/${product}/categories/${category.id}`);
    expect(await stateOf(product)).toBe('not_ready');
  });

  it('follows the components of a bundle', async () => {
    await json('POST', `${base}/relation-types`, {
      code: 'bundle',
      label: 'Bundle',
      source_entity_types: ['product'],
      target_entity_types: ['product'],
      acyclic: true
    });
    const part = await entity(other);
    const relation = await json<{ id: string }>('POST', `${base}/relations`, {
      type_code: 'bundle',
      source_id: product,
      target_id: part
    });
    expect(await stateOf(product)).toBe('ready');
    // The part is archived with the record above it
    await json('POST', `${base}/entities/${other}/archive`, { reason: 'discontinued' });
    expect(await stateOf(product)).toBe('not_ready');
    await json('PATCH', `${base}/entities/${other}`, { status: 'draft' });
    expect(await stateOf(product)).toBe('ready');
    await json('POST', `${base}/entities/${other}/archive`, { reason: 'discontinued' });
    expect(await stateOf(product)).toBe('not_ready');
    await json('DELETE', `${base}/relations/${relation.id}`);
    expect(await stateOf(product)).toBe('ready');
  });

  it('follows required documents, also when one expires without a write', async () => {
    const today = dateOf(now);
    await json('PUT', `${base}/entity-types/${typeId}/asset-requirements`, {
      requirements: [
        { channel: 'web', role_code: 'certificate', kind: 'document', min_count: 1, blocking: true }
      ]
    });
    expect(await stateOf(product)).toBe('not_ready');
    const assetId = randomUUID();
    await db.assets.createAsset({
      id: assetId,
      workspace_id: 'default',
      kind: 'document',
      name: 'ce.pdf',
      content_type: 'application/pdf',
      size: 1,
      sha256: 'a'.repeat(64),
      file_key: randomUUID(),
      width: null,
      height: null,
      duration_ms: null,
      has_thumbnail: false,
      tags: [],
      source: 'uploaded',
      licence: 'licensed',
      licence_holder: null,
      licence_note: null,
      expires_at: addDays(today, 100),
      phash: null,
      duplicate_of: null,
      duplicate_kind: null,
      duplicate_dismissed: false,
      created_by: null,
      updated_by: null,
      created_at: now,
      updated_at: now
    });
    await json('POST', `${base}/entities/${product}/assets`, {
      asset_id: assetId,
      role: 'certificate'
    });
    expect(await stateOf(product)).toBe('ready');

    // As time would do it, past every write that marks the record
    const {
      created_by_name: _,
      usage_count: __,
      duplicate_of_name: ___,
      ...asset
    } = (await db.assets.getAsset('default', assetId))!;
    await db.assets.updateAsset({ ...asset, expires_at: addDays(today, -1) });
    expect(await stateOf(product)).toBe('ready');
    expect(await markExpiredAssets(db)).toBe(1);
    expect(await stateOf(product)).toBe('not_ready');
  });

  it('keeps the last status until the product is evaluated again', async () => {
    await settle();
    await requireNames();
    expect(await listed('ready')).toEqual(expect.arrayContaining([product, other]));
    expect(await stateOf(product)).toBe('not_ready');
  });

  it('is kept by a saved view and refused for a locale the user cannot read', async () => {
    const view = await json<{ query: unknown }>('POST', `${base}/saved-views`, {
      name: 'Ready',
      entity_type_id: typeId,
      query: { readiness: 'ready', readiness_channel: 'web', readiness_locale: 'en' }
    });
    expect(view.query).toEqual({
      readiness: 'ready',
      readiness_channel: 'web',
      readiness_locale: 'en'
    });
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'swede',
      email: null,
      display_name: 'swede',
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
      [{ role_id: 'viewer', catalogs: [], locales: ['sv-SE'], attribute_groups: [] }],
      now
    );
    const cookie = await login('swede');
    const asked = (locale: string) => send('GET', query('ready', locale, 'web'), undefined, cookie);
    expect((await asked('en')).status).toBe(403);
    expect((await asked('sv-SE')).status).toBe(200);
  });

  it('cannot decide what a smart category holds', async () => {
    await json('POST', `${base}/category-trees`, { code: 'menu', label: 'Menu', kind: 'channel' });
    const create = (code: string, criteria: object) =>
      send('POST', `${base}/category-trees/menu/categories`, {
        code,
        label: code,
        rule: { entity_type_id: typeId, status: 'draft', ...criteria }
      });
    expect((await create('drafts', {})).ok).toBe(true);
    const about = { readiness: 'ready', readiness_channel: 'web', readiness_locale: 'en' };
    expect((await create('ready', about)).status).toBe(400);
  });
});

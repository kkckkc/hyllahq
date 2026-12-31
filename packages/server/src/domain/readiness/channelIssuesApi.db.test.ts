import { randomUUID } from 'node:crypto';
import type {
  ChannelIssueGroups,
  ChannelIssues,
  ChannelReadiness,
  ReadinessIssue
} from '@hyllahq/api-types/readinessContract';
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
import { parseCsv } from '../transfers/csv';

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
let first: string;
let second: string;
let secret: string;
let secretGroup: string;

const send = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(method: string, path: string, body?: unknown, cookie = admin) => {
  const response = await send(method, path, body, cookie);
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
  await json('POST', `${base}/category-trees`, { code: 'menu', label: 'Menu' });
  await json('POST', `${base}/channels`, {
    code: 'web',
    label: 'Web',
    syndication_level: 1,
    requires_category: true,
    category_trees: [{ tree_code: 'menu', role: 'navigation' }],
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
  secretGroup = randomUUID();
  await db.attributes.createGroup({
    id: secretGroup,
    workspace_id: 'default',
    code: 'secret',
    label: 'Secret',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 1,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group, secretGroup]);
  secret = await attribute('secret', { group_ids: [secretGroup] });
  name = await attribute('name', { localizable: true });
  product = await entity();
  first = await entity(product);
  second = await entity(product);
  await db.readiness.markStale('default', {}, randomUUID(), now);
});

afterEach(() => db.core.close());

type Limits = { catalogs?: string[]; locales?: string[]; attribute_groups?: string[] };

/** Signs in a new reader who is limited to this. */
const reader = async (username: string, limits: Limits) => {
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
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [], ...limits }],
    now
  );
  return login(username);
};

const report = (query = '', cookie = admin) =>
  json<ChannelIssues>('GET', `${base}/channels/web/issues?limit=100${query}`, undefined, cookie);

const sorted = (issues: readonly ReadinessIssue[]) =>
  issues
    .map(issue => JSON.stringify({ ...issue, entity_ids: issue.entity_ids.toSorted() }))
    .toSorted();

/** That the report tells the user the same as the record itself. */
const expectSame = async (cookie = admin) => {
  const { channels } = await json<{ channels: ChannelReadiness[] }>(
    'GET',
    `${base}/entities/${product}/readiness`,
    undefined,
    cookie
  );
  const { issues } = channels.find(channel => channel.channel === 'web')!;
  const { items, total, counts } = await report('', cookie);
  expect(sorted(items.map(item => item.issue))).toEqual(sorted(issues));
  expect(total).toBe(issues.length);
  expect(counts.blocking + counts.warning).toBe(issues.length);
  return issues.map(issue => issue.code);
};

const requireAll = (...ids: string[]) =>
  json('PUT', `${base}/entity-types/${typeId}/requirements`, {
    requirements: ids.map(attribute_id => ({ channel: 'web', attribute_id }))
  });

const reject = (more: Record<string, unknown> = {}) =>
  json('POST', `${base}/channels/web/rejections`, {
    rejections: [{ entity_id: first, reason: 'GTIN fails checksum', ...more }]
  });

/** A product with an issue of most kinds. */
const breakThings = async () => {
  const strict = await attribute('strict');
  const soft = await attribute('soft', { config: { pattern: '^[A-Z]+$', severity: 'warning' } });
  await requireAll(name, secret);
  await put(product, name, 'Chair', 'en');
  await put(product, strict, 'lower');
  await put(product, soft, 'lower');
  await json('PATCH', `${base}/attributes/${strict}`, { config: { pattern: '^[A-Z]+$' } });
  await reject({ field: strict, locale: 'en', code: 'G1' });
  await settle();
};

const document = async (expires: string) => {
  const id = randomUUID();
  await db.assets.createAsset({
    id,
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
    expires_at: expires,
    phash: null,
    duplicate_of: null,
    duplicate_kind: null,
    duplicate_dismissed: false,
    created_by: null,
    updated_by: null,
    created_at: now,
    updated_at: now
  });
  await json('POST', `${base}/entities/${product}/assets`, { asset_id: id, role: 'certificate' });
  return id;
};

describe('the requirements of a channel', () => {
  const required = () =>
    json<{ attribute_id: string }[]>('GET', `${base}/channels/web/requirements`);

  it('tell whether the entity type or a family sets them', async () => {
    expect(await required()).toEqual([]);
    const family = (await db.entities.getDefaultFamily('default', typeId))!.id;
    const set = (owner: string, attribute_id: string) =>
      json('PUT', `${base}/${owner}/requirements`, {
        requirements: [{ channel: 'web', attribute_id }]
      });
    await set(`families/${family}`, secret);
    await set(`entity-types/${typeId}`, name);
    const ofType = { attribute_id: name, entity_type_id: typeId, family_id: null };
    const rows = await required();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        ofType,
        { attribute_id: secret, entity_type_id: typeId, family_id: family }
      ])
    );

    // The family inherits what the type comes to require
    await set(`entity-types/${typeId}`, secret);
    expect(await required()).toEqual([{ ...ofType, attribute_id: secret }]);

    // An attribute that left the groups of the type is not required any more
    await db.entities.setEntityTypeGroups('default', typeId, [group]);
    expect(await required()).toEqual([]);
    expect((await send('GET', `${base}/channels/gone/requirements`)).status).toBe(404);
  });
});

describe('the issues of a channel', () => {
  it('are those the record shows, for an administrator', async () => {
    await breakThings();
    expect(new Set(await expectSame())).toEqual(
      new Set(['required', 'fallback', 'invalid', 'rule_warning', 'rejected', 'category'])
    );
    const { items } = await report('&code=required');
    expect(items).toMatchObject([
      {
        issue: { attribute_id: secret },
        product: {
          id: product,
          title: 'Chair',
          entity_type_id: typeId,
          family_id: (await db.entities.getDefaultFamily('default', typeId))!.id
        },
        can_edit: true
      }
    ]);
    expect(items[0]!.records.map(record => record.id).toSorted()).toEqual([first, second].sort());
  });

  it('are those the record shows, for users who can read a part', async () => {
    await breakThings();
    const swedish = await expectSame(await reader('swedish', { locales: ['sv-SE'] }));
    // The value that is sent instead is out of reach, so to them it is just missing
    expect(swedish).not.toContain('fallback');
    expect(swedish).not.toContain('rejected');
    const open = await reader('open', { attribute_groups: [group] });
    expect(await expectSame(open)).not.toContain('required');
    expect((await report('', open)).items.every(item => !item.can_edit)).toBe(true);
    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'eu',
      label: 'EU',
      created_at: now
    });
    const outside = await report('', await reader('outside', { catalogs: ['eu'] }));
    expect(outside).toMatchObject({ items: [], total: 0, counts: { blocking: 0, codes: [] } });
  });

  it('can be limited, and count what the other choices hold', async () => {
    await breakThings();
    const all = await report();
    const warnings = await report('&severity=warning');
    expect(warnings.items.every(item => item.issue.severity === 'warning')).toBe(true);
    expect(warnings.total).toBe(all.counts.warning);
    expect(warnings.counts).toMatchObject({ blocking: all.counts.blocking });
    const rejected = await report('&code=rejected');
    expect(rejected).toMatchObject({ total: 1, counts: { blocking: 1, warning: 0 } });
    expect(rejected.counts.codes).toEqual(all.counts.codes);
    const swedish = await report('&locale=sv-SE');
    expect(swedish.items.some(item => item.issue.locale === 'en')).toBe(false);
    expect(swedish.items.some(item => item.issue.locale === null)).toBe(true);
    const page = await json<ChannelIssues>('GET', `${base}/channels/web/issues?limit=1&offset=1`);
    expect(page.items).toEqual([all.items[1]]);
    expect((await send('GET', `${base}/channels/gone/issues`)).status).toBe(404);
  });

  it('are grouped by what is wrong, without what only one record has', async () => {
    await breakThings();
    const { items, total } = await json<ChannelIssueGroups>(
      'GET',
      `${base}/channels/web/issues/groups?limit=100`
    );
    expect(total).toBe(items.length);
    expect(items.find(item => item.issue.attribute_id === secret)).toMatchObject({
      issue: { code: 'required' },
      records: 2
    });
    const rejected = items.find(item => item.issue.code === 'rejected')!;
    expect(rejected).toMatchObject({ rejected_field: expect.any(String), records: 1 });
    expect(rejected.issue).not.toHaveProperty('rejection');
    const open = await json<ChannelIssueGroups>(
      'GET',
      `${base}/channels/web/issues/groups`,
      undefined,
      await reader('narrow', { attribute_groups: [group] })
    );
    expect(open.items.some(item => item.issue.attribute_id === secret)).toBe(false);
    const about = await report(`&attribute_id=${secret}`);
    expect(about.items.every(item => item.issue.attribute_id === secret)).toBe(true);
    expect(about.total).toBe(1);
  });

  it('go at once when a rejection is dismissed, and tell what is still to be checked', async () => {
    await reject();
    expect((await report('&code=rejected')).total).toBe(0);
    expect((await report()).pending).toBe(1);
    await settle();
    const { items, pending } = await report('&code=rejected');
    expect(pending).toBe(0);
    await json('DELETE', `${base}/entities/${product}/rejections/${items[0]!.issue.rejection!.id}`);
    expect((await report('&code=rejected')).total).toBe(0);
  });

  it('warn of an asset that comes to expire within the warning period', async () => {
    const today = dateOf(now);
    await json('PUT', `${base}/entity-types/${typeId}/asset-requirements`, {
      requirements: [
        { channel: 'web', role_code: 'certificate', kind: 'document', min_count: 1, blocking: true }
      ]
    });
    const id = await document(addDays(today, 100));
    await settle();
    expect((await report('&code=asset')).total).toBe(0);
    // As time would do it, past every write that marks the record
    const {
      created_by_name: _,
      usage_count: __,
      duplicate_of_name: ___,
      ...asset
    } = (await db.assets.getAsset('default', id))!;
    await db.assets.updateAsset({ ...asset, expires_at: addDays(today, 30) });
    await markExpiredAssets(db);
    await settle();
    expect((await report('&code=asset')).items).toMatchObject([
      { issue: { severity: 'warning', asset_status: 'expiring' } }
    ]);
  });

  it('are exported with a line for each record, held to what the user can read', async () => {
    await breakThings();
    const lines = async (query = '', cookie = admin) => {
      const response = await send(
        'GET',
        `${base}/channels/web/issues/export${query}`,
        undefined,
        cookie
      );
      expect(response.status).toBe(200);
      const [header, ...rows] = parseCsv((await response.text()).replace(/^\uFEFF/, ''));
      return rows.map(row => Object.fromEntries(row.map((value, at) => [header![at]!, value])));
    };
    const missing = await lines('?code=required');
    expect(missing).toHaveLength(2);
    expect(await report('&code=required')).toMatchObject({ total: 1, lines: 2 });
    expect(missing[0]).toMatchObject({
      product_id: product,
      product_title: 'Chair',
      severity: 'blocking',
      attribute: 'secret'
    });
    expect(await lines('?code=rejected')).toMatchObject([
      { record_id: first, message: 'GTIN fails checksum', channel_code: 'G1', attribute: 'strict' }
    ]);
    const open = await reader('open', { attribute_groups: [group] });
    expect(await lines('?code=required', open)).toEqual([]);
  });

  it('gives an export to no one but who started it', async () => {
    const { id } = await json<{ id: string }>('POST', `${base}/channels/web/issues/exports`, {});
    const get = (cookie: string) =>
      send('GET', `${base}/channels/web/issues/exports/${id}`, undefined, cookie);
    expect(await (await get(admin)).json()).toMatchObject({ status: 'queued', file: null });
    expect((await get(await reader('other', {}))).status).toBe(404);
  });
});

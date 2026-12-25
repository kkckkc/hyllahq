import { randomUUID } from 'node:crypto';
import type { MergePreview } from '@hyllahq/api-types/entitiesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { AssetDb } from '../assets/db/assetsDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { setValue } from '../values/valueService';
import { everyDefaultAssetRole } from '../assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;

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

let typeId: string;
let groupId: string;
let name: string;
let colour: string;
let size: string;
let ean: string;
let weight: string;
let related: string;
let definitionId: string;

const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
  (
    await ok('POST', `${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [groupId],
      ...extra
    })
  ).id;

const record = (body: Record<string, unknown> = {}) =>
  ok('POST', `${base}/entities`, { entity_type_id: typeId, ...body });
const root = (body: Record<string, unknown> = {}) =>
  record({ variant_definition_id: definitionId, ...body });
const colourOf = (parent: Json, value: string) =>
  record({ parent_id: parent.id, axis_values: { [colour]: value } });
const sizeOf = (parent: Json, value: string) =>
  record({ parent_id: parent.id, axis_values: { [size]: value } });

const valuePath = (id: string, attributeId: string, locale = '*') =>
  `${base}/entities/${id}/values/${attributeId}/${locale}/*/*`;
const put = (id: string, attributeId: string, value: unknown, locale = '*') =>
  ok('PUT', valuePath(id, attributeId, locale), { value });
const shown = async (id: string, attributeId: string, locale = '*') =>
  (await (await call('GET', valuePath(id, attributeId, locale))).json()) as {
    value?: unknown;
    outdated?: boolean;
  };

const preview = (id: string, into: string, cookie = admin) =>
  call('POST', `${base}/entities/${id}/merge-preview`, { into }, cookie);

const merge = async (
  id: string,
  into: string,
  choices: Record<string, 'survivor' | 'merged'> = {}
) => {
  const { revision } = await ok<MergePreview>('POST', `${base}/entities/${id}/merge-preview`, {
    into
  });
  return ok('POST', `${base}/entities/${id}/merge`, { into, revision, choices });
};

const asset = async (label: string) => {
  const row: AssetDb = {
    id: randomUUID(),
    workspace_id: 'default',
    kind: 'image',
    name: label,
    content_type: 'image/jpeg',
    size: 1000,
    sha256: 'a'.repeat(64),
    file_key: randomUUID(),
    width: null,
    height: null,
    duration_ms: null,
    has_thumbnail: false,
    tags: [],
    source: 'uploaded',
    licence: 'unknown',
    licence_holder: null,
    licence_note: null,
    expires_at: null,
    phash: null,
    duplicate_of: null,
    duplicate_kind: null,
    duplicate_dismissed: false,
    created_by: null,
    updated_by: null,
    created_at: now,
    updated_at: now
  };
  await db.assets.createAsset(row);
  return row.id;
};

const link = (id: string, assetId: string, role: string) =>
  ok('POST', `${base}/entities/${id}/assets`, { asset_id: assetId, role });
const assetsOf = async (id: string) =>
  (
    await ok<{ asset: { id: string }; role: string; entity_id: string }[]>(
      'GET',
      `${base}/entities/${id}/assets`
    )
  ).map(one => `${one.role}:${one.asset.id}:${one.entity_id}`);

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

  groupId = (await ok('POST', `${base}/attribute-groups`, { code: 'general', label: 'General' }))
    .id;
  name = await attribute('name');
  colour = await attribute('colour');
  size = await attribute('size');
  ean = await attribute('ean');
  weight = await attribute('weight');
  const type = await ok('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    asset_roles: everyDefaultAssetRole(),
    base_group_ids: [groupId],
    identifier_types: [
      { code: 'erp', label: 'ERP', format: 'text' },
      { code: 'gtin', label: 'GTIN', format: 'text' }
    ]
  });
  typeId = type.id;
  related = await attribute('related', {
    type: 'entity_reference',
    config: { entity_types: ['product'], multiple: true }
  });
  definitionId = (
    await ok('POST', `${base}/families/${type['default_family_id']}/variant-definitions`, {
      code: 'colour_size',
      label: 'Colour and size',
      levels: [
        { axes: [colour], attributes: [] },
        { axes: [size], attributes: [ean] }
      ]
    })
  ).id;
});

afterEach(() => db.core.close());

describe('merging records', () => {
  it('moves values, keeping the picked side where the records differ', async () => {
    const survivor = await root();
    const duplicate = await root();
    await put(survivor.id, name, 'Shell jacket');
    await put(duplicate.id, name, 'Shell Jacket 3L');
    await put(duplicate.id, weight, '410 g');

    const compared = await ok<MergePreview>(
      'POST',
      `${base}/entities/${duplicate.id}/merge-preview`,
      { into: survivor.id }
    );
    expect(compared.choices).toMatchObject([
      { kind: 'value', survivor_value: 'Shell jacket', merged_value: 'Shell Jacket 3L' }
    ]);
    expect(compared.summary.values).toBe(1);

    await merge(duplicate.id, survivor.id, { [compared.choices[0]!.key]: 'merged' });
    expect((await shown(survivor.id, name)).value).toBe('Shell Jacket 3L');
    expect((await shown(survivor.id, weight)).value).toBe('410 g');
  });

  it('merges variants with the same axes and moves the others', async () => {
    const survivor = await root();
    const duplicate = await root();
    const black = await colourOf(survivor, 'black');
    const blackM = await sizeOf(black, 'M');
    const otherBlack = await colourOf(duplicate, 'black');
    const otherM = await sizeOf(otherBlack, 'M');
    const otherL = await sizeOf(otherBlack, 'L');
    const green = await colourOf(duplicate, 'green');
    const greenM = await sizeOf(green, 'M');
    await put(otherM.id, ean, '111');

    await merge(duplicate.id, survivor.id);

    const tree = await ok<{ items: { id: string; parent_id: string | null }[] }>(
      'GET',
      `${base}/entities/${survivor.id}/tree`
    );
    expect(Object.fromEntries(tree.items.map(item => [item.id, item.parent_id]))).toEqual({
      [survivor.id]: null,
      [black.id]: survivor.id,
      [blackM.id]: black.id,
      [otherL.id]: black.id,
      [green.id]: survivor.id,
      [greenM.id]: green.id
    });
    expect((await shown(blackM.id, ean)).value).toBe('111');
    // The ids of merged variants lead to their twins
    expect((await ok('GET', `${base}/entities/${otherM.id}`)).id).toBe(blackM.id);
  });

  it('moves identifiers, categories, catalogs, relations and references', async () => {
    await ok('POST', '/workspaces/default/catalogs', { code: 'sweden', label: 'Sweden' });
    await ok('POST', `${base}/category-trees`, { code: 'master', label: 'Master', kind: 'master' });
    const category = await ok('POST', `${base}/category-trees/master/categories`, {
      code: 'jackets',
      label: 'Jackets',
      parent_id: null
    });
    await ok('POST', `${base}/relation-types`, { code: 'accessory', label: 'Accessory' });
    const survivor = await record();
    const duplicate = await record({ catalog_codes: ['sweden'] });
    const hood = await record();
    const holder = await record();
    await ok('POST', `${base}/entities/${duplicate.id}/identifiers`, {
      system: 'erp',
      identifier: '1001'
    });
    await ok('POST', `${base}/entities/${duplicate.id}/categories`, { category_id: category.id });
    const relate = (source_id: string, target_id: string) =>
      ok('POST', `${base}/relations`, { type_code: 'accessory', source_id, target_id });
    await relate(duplicate.id, hood.id);
    await relate(duplicate.id, survivor.id);
    await put(holder.id, related, [duplicate.id, survivor.id]);

    await merge(duplicate.id, survivor.id);

    expect(await ok('GET', `${base}/identifiers/erp/1001`)).toMatchObject({ id: survivor.id });
    expect(await ok('GET', `${base}/entities/${survivor.id}/categories`)).toMatchObject([
      { id: category.id }
    ]);
    expect(await ok('GET', `${base}/entities/${survivor.id}/catalogs`)).toMatchObject([
      { code: 'sweden' }
    ]);
    expect(await ok('GET', `${base}/entities/${survivor.id}/relations`)).toMatchObject([
      { other_id: hood.id, direction: 'outgoing' }
    ]);
    expect((await shown(holder.id, related)).value).toEqual([survivor.id]);
  });

  it('moves pins in smart categories, but no exclusions', async () => {
    await ok('POST', `${base}/category-trees`, { code: 'master', label: 'Master', kind: 'master' });
    const smart = (code: string, rule: object) =>
      ok('POST', `${base}/category-trees/master/categories`, {
        code,
        label: code,
        rule: { entity_type_id: typeId, ...rule }
      });
    const survivor = await record();
    const duplicate = await record();
    const archived = await smart('archived', { status: 'archived' });
    const kept = await smart('kept', { status: 'archived' });
    const all = await smart('all', {});
    await ok('POST', `${base}/entities/${duplicate.id}/categories`, { category_id: archived.id });
    await ok('DELETE', `${base}/entities/${duplicate.id}/categories/${all.id}`);
    await ok('POST', `${base}/entities/${duplicate.id}/categories`, { category_id: kept.id });
    await ok('POST', `${base}/entities/${survivor.id}/categories`, { category_id: kept.id });

    await merge(duplicate.id, survivor.id);

    const placed = await ok<{ code: string; reason: string }[]>(
      'GET',
      `${base}/entities/${survivor.id}/categories`
    );
    expect(placed.map(one => `${one.code}:${one.reason}`).sort()).toEqual([
      'all:rule',
      'archived:pinned',
      'kept:pinned'
    ]);
  });

  it('moves channel signals to the survivor', async () => {
    const [merged, survivor] = [await record(), await record()];
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'web',
      label: 'Web',
      locale_codes: [],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: now
    });
    await ok('POST', `${base}/channels/web/signals`, {
      signals: [{ entity_id: merged.id, date: '2026-03-01', kind: 'rating', value: 4 }]
    });

    await merge(merged.id, survivor.id);

    expect(await ok('GET', `${base}/entities/${survivor.id}/signals`)).toMatchObject({
      items: [{ entity_id: survivor.id, value: 4 }],
      total: 1
    });
  });

  it('moves asset links, and the picked asset keeps a single role', async () => {
    const [first, second, extra] = [await asset('a'), await asset('b'), await asset('c')];
    const survivor = await record();
    const duplicate = await record();
    await link(survivor.id, first, 'main');
    await link(duplicate.id, second, 'main');
    await link(duplicate.id, extra, 'detail');

    const compared = await ok<MergePreview>(
      'POST',
      `${base}/entities/${duplicate.id}/merge-preview`,
      { into: survivor.id }
    );
    expect(compared.choices).toMatchObject([{ kind: 'asset', role: 'main' }]);
    await merge(duplicate.id, survivor.id, { [compared.choices[0]!.key]: 'merged' });

    expect((await assetsOf(survivor.id)).toSorted()).toEqual(
      [
        `main:${second}:${survivor.id}`,
        `gallery:${first}:${survivor.id}`,
        `detail:${extra}:${survivor.id}`
      ].toSorted()
    );
  });

  it('keeps translations current only when their source stays the same', async () => {
    await ok('POST', `${base}/locales`, { code: 'en', label: 'English' });
    await ok('POST', `${base}/locales`, { code: 'sv', label: 'Swedish', fallback_code: 'en' });
    const title = await attribute('title', { localizable: true });
    const description = await attribute('description', { localizable: true });
    const survivor = await record();
    const duplicate = await record();
    await put(survivor.id, title, 'Jacket', 'en');
    await put(duplicate.id, title, 'Coat', 'en');
    await put(duplicate.id, title, 'Rock', 'sv');
    await put(duplicate.id, description, 'Warm', 'en');
    await put(duplicate.id, description, 'Varm', 'sv');

    await merge(duplicate.id, survivor.id);

    expect(await shown(survivor.id, description, 'sv')).toMatchObject({ outdated: false });
    expect(await shown(survivor.id, title, 'sv')).toMatchObject({ outdated: true });
  });

  it('moves open conflicts with their values', async () => {
    const survivor = await record();
    const duplicate = await record();
    await put(duplicate.id, name, 'By hand');
    await setValue(
      db,
      { workspaceId: 'default' },
      { entityId: duplicate.id, attributeId: name, source: 'import:erp' },
      'From ERP'
    );

    await merge(duplicate.id, survivor.id);

    const open = await db.conflicts.listConflicts('default', { status: 'open' });
    expect(open).toMatchObject([{ entity_id: survivor.id, upstream_value: 'From ERP' }]);
  });

  it('leads the old id to the survivor and refuses writes to it', async () => {
    const survivor = await record();
    const duplicate = await record();
    const last = await record();
    await merge(duplicate.id, survivor.id);

    expect(await ok('GET', `${base}/entities/${duplicate.id}`)).toMatchObject({
      id: survivor.id,
      merged_from: { id: duplicate.id }
    });
    for (const [method, path, body] of [
      ['PATCH', `${base}/entities/${duplicate.id}`, { status: 'active' }],
      ['DELETE', `${base}/entities/${duplicate.id}`, undefined],
      ['PUT', valuePath(duplicate.id, name), { value: 'x' }]
    ] as const) {
      const response = await call(method, path, body);
      expect(response.status, path).toBe(409);
      expect(await response.text()).toContain(survivor.id);
    }
    const found = await ok<{ items: { id: string }[] }>('GET', `${base}/search?q=${duplicate.id}`);
    expect(found.items.map(item => item.id)).toEqual([survivor.id]);

    // Merging the survivor keeps the first id one step from where it went
    await merge(survivor.id, last.id);
    expect((await ok('GET', `${base}/entities/${duplicate.id}`)).id).toBe(last.id);

    await ok('DELETE', `${base}/entities/${last.id}`);
    expect((await call('GET', `${base}/entities/${duplicate.id}`)).status).toBe(404);
  });

  it('lists the history of the merged record and refuses restoring past the merge', async () => {
    const survivor = await record();
    const duplicate = await record();
    await put(duplicate.id, name, 'Old name');
    await merge(duplicate.id, survivor.id);

    type Version = {
      sequence: number;
      merged_record: string | null;
      restorable: boolean;
      change_count: number;
    };
    const { items } = await ok<{ items: Version[] }>(
      'GET',
      `${base}/entities/${survivor.id}/history`
    );
    const theirs = items.filter(item => item.merged_record === duplicate.id);
    expect(theirs).toHaveLength(2);
    expect(theirs.every(item => !item.restorable)).toBe(true);
    expect(items[0]).toMatchObject({ merged_record: null, restorable: true });

    const detail = await ok<{ changes: unknown[] }>(
      'GET',
      `${base}/entities/${survivor.id}/history/${theirs[0]!.sequence}`
    );
    expect(detail.changes).toHaveLength(theirs[0]!.change_count);

    const own = items.filter(item => item.merged_record === null).at(-1)!;
    const restore = await call(
      'POST',
      `${base}/entities/${survivor.id}/history/${own.sequence}/restore`
    );
    expect(restore.status).toBe(400);
    expect(await restore.text()).toContain('merged');
  });

  it('records the merge in the audit log and the change feed', async () => {
    const survivor = await record();
    const duplicate = await record();
    await merge(duplicate.id, survivor.id);

    const audit = await ok<{ items: unknown[] }>('GET', `${base}/audit?action=merge`);
    expect(audit.items).toMatchObject([
      { target_id: duplicate.id, new_value: { merged_into: survivor.id } }
    ]);
    const { events } = await ok<{ events: { type: string; subject: { id: string } }[] }>(
      'GET',
      `${base}/events?after=0`
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'record.deleted',
        subject: expect.objectContaining({ id: duplicate.id }),
        changes: expect.arrayContaining([
          expect.objectContaining({ target_key: 'merged_into', new_value: survivor.id })
        ])
      })
    );
  });

  it('refuses a merge compared against records that have changed', async () => {
    const survivor = await record();
    const duplicate = await record();
    const { revision } = await ok<MergePreview>(
      'POST',
      `${base}/entities/${duplicate.id}/merge-preview`,
      { into: survivor.id }
    );
    await put(duplicate.id, name, 'Changed');
    const response = await call('POST', `${base}/entities/${duplicate.id}/merge`, {
      into: survivor.id,
      revision
    });
    expect(response.status).toBe(409);
    expect((await ok('GET', `${base}/entities/${duplicate.id}`)).id).toBe(duplicate.id);
  });

  it('refuses records that cannot be merged', async () => {
    const survivor = await record();
    const tree = await root();
    const variant = await colourOf(tree, 'black');
    expect((await preview(survivor.id, survivor.id)).status).toBe(400);
    expect((await preview(variant.id, survivor.id)).status).toBe(400);
    expect((await preview(tree.id, survivor.id)).status).toBe(400);
    expect((await preview(survivor.id, tree.id)).status).toBe(200);
  });

  it('requires the right to edit both records', async () => {
    for (const code of ['sweden', 'norway']) {
      await ok('POST', '/workspaces/default/catalogs', { code, label: code });
    }
    await ok('POST', `${base}/locales`, { code: 'sv', label: 'Swedish' });
    const swedish = await record({ catalog_codes: ['sweden'] });
    const norwegian = await record({ catalog_codes: ['norway'] });
    const editor = await userWith('editor', [{ role: 'editor', catalogs: ['sweden'] }]);
    const reader = await userWith('reader', [
      { role: 'editor', catalogs: ['sweden'] },
      { role: 'viewer', catalogs: ['norway'] }
    ]);
    const translator = await userWith('translator', [{ role: 'editor', locales: ['sv'] }]);
    expect((await preview(norwegian.id, swedish.id, editor)).status).toBe(404);
    expect((await preview(norwegian.id, swedish.id, reader)).status).toBe(403);
    expect((await preview(norwegian.id, swedish.id, translator)).status).toBe(403);

    await merge(norwegian.id, swedish.id);
    // The survivor is now in both catalogs, so both editors reach the old id
    expect((await call('GET', `${base}/entities/${norwegian.id}`, undefined, editor)).status).toBe(
      200
    );
    // It says nothing to someone who cannot see where the record went
    await ok('POST', '/workspaces/default/catalogs', { code: 'denmark', label: 'denmark' });
    const outsider = await userWith('outsider', [{ role: 'viewer', catalogs: ['denmark'] }]);
    expect(
      (await call('GET', `${base}/entities/${norwegian.id}`, undefined, outsider)).status
    ).toBe(404);
  });
});

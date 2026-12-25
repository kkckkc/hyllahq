import { randomUUID } from 'node:crypto';
import type { AssetUsage, EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { bytesOf, streamOf } from '../../storage/fileStorage';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { LOCALE_FILE_SCOPE } from './assetLocaleFiles';
import { ASSET_SCOPE } from './assetService';
import type { AssetDb } from './db/assetsDatabase';
import { everyDefaultAssetRole } from './defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let storage: ReturnType<typeof createMemoryStorage>;

type Json = Record<string, unknown> & { id: string };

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

type Held = { role: string; catalogs?: string[]; locales?: string[]; attribute_groups?: string[] };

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
    grants.map(({ role, catalogs = [], locales = [], attribute_groups = [] }) => ({
      role_id: role,
      catalogs,
      locales,
      attribute_groups
    })),
    now
  );
  return login(username);
};

const request = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  request(method, path, { cookie }, body);

const create = async (path: string, body: Record<string, unknown>) => {
  const response = await call('POST', path, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json()) as Json;
};

let typeId: string;
let colour: string;
let size: string;
let model: Json;
let moss: Json;
let mossM: Json;
let black: Json;

const assetNamed = async (name: string, kind: AssetDb['kind'] = 'image') => {
  const asset: AssetDb = {
    id: randomUUID(),
    workspace_id: 'default',
    kind,
    name,
    content_type:
      kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf',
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
  await db.assets.createAsset(asset);
  return asset;
};

const entityAssets = `${base}/entities`;

const link = (entityId: string, assetId: string, role: string, cookie = admin) =>
  call('POST', `${entityAssets}/${entityId}/assets`, { asset_id: assetId, role }, cookie);

const linked = async (entityId: string, assetId: string, role: string) => {
  const response = await link(entityId, assetId, role);
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json()) as Json;
};

const list = async (entityId: string, cookie = admin) => {
  const response = await call('GET', `${entityAssets}/${entityId}/assets`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as EntityAsset[];
};

/** What the record has: the effective links as `role:name`. */
const has = async (entityId: string) =>
  (await list(entityId)).filter(a => a.effective).map(a => `${a.role}:${a.asset.name}`);

const createApplication = () => {
  storage = createMemoryStorage();
  return createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    storage,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

const createDatabase = seededTestDatabase(async seeded => {
  db = seeded;
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApplication();
  admin = await login('admin');

  const group = await create(`${base}/attribute-groups`, {
    code: 'general',
    label: 'General'
  });
  const attribute = async (code: string) =>
    (
      await create(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  colour = await attribute('colour');
  size = await attribute('size');
  const type = await create(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    asset_roles: everyDefaultAssetRole(),
    base_group_ids: [group.id]
  });
  typeId = type.id;
  const definition = await create(
    `${base}/families/${type['default_family_id']}/variant-definitions`,
    {
      code: 'colour_size',
      label: 'Colour and size',
      levels: [
        { axes: [colour], attributes: [] },
        { axes: [size], attributes: [] }
      ]
    }
  );
  const entity = (body: Record<string, unknown>) =>
    create(`${base}/entities`, { entity_type_id: typeId, ...body });
  model = await entity({ variant_definition_id: definition.id });
  moss = await entity({
    parent_id: model.id,
    axis_values: { [colour]: 'Moss' }
  });
  black = await entity({
    parent_id: model.id,
    axis_values: { [colour]: 'Black' }
  });
  mossM = await entity({ parent_id: moss.id, axis_values: { [size]: 'M' } });
});

beforeEach(async () => {
  db = await createDatabase();
  app = createApplication();
});

afterEach(() => db.core.close());

describe('asset roles', () => {
  it('starts a workspace with the usual roles, and a new workspace too', async () => {
    const roles = (await (await call('GET', `${base}/asset-roles`)).json()) as {
      code: string;
      single: boolean;
      demote_to: string | null;
    }[];
    expect(roles.map(role => role.code)).toEqual([
      'main',
      'gallery',
      'detail',
      'lifestyle',
      'swatch',
      'spin_360',
      'product_video',
      'size_chart',
      'care_instructions',
      'certificate',
      'test_report',
      'safety_information'
    ]);
    expect(roles[0]).toMatchObject({ single: true, demote_to: 'gallery' });

    await create('/workspaces', { id: 'second', name: 'Second' });
    const second = (await (
      await call('GET', '/workspaces/second/asset-roles')
    ).json()) as unknown[];
    expect(second).toHaveLength(12);
  });

  it('creates, changes and deletes roles, and keeps those with links', async () => {
    const created = await call('POST', `${base}/asset-roles`, {
      code: 'manual',
      label: 'Manual',
      kinds: ['document']
    });
    expect(created.status).toBe(201);
    // A role is accepted by a type once the type lists it
    expect(
      (
        await call('PATCH', `${base}/entity-types/${typeId}`, {
          asset_roles: [...everyDefaultAssetRole(), { role: 'manual', kinds: null }]
        })
      ).status
    ).toBe(200);
    expect(await created.json()).toMatchObject({
      single: false,
      demote_to: null
    });
    expect(
      (
        await call('POST', `${base}/asset-roles`, {
          code: 'manual',
          label: 'x',
          kinds: ['image']
        })
      ).status
    ).toBe(409);
    // Only a role with one link per level demotes, and to one that takes its kinds
    expect(
      (
        await call('POST', `${base}/asset-roles`, {
          code: 'hero',
          label: 'Hero',
          kinds: ['image'],
          single: true,
          demote_to: 'manual'
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/asset-roles/manual`, {
          label: 'User manual'
        })
      ).status
    ).toBe(200);

    const pdf = await assetNamed('manual.pdf', 'document');
    await linked(model.id, pdf.id, 'manual');
    expect((await call('DELETE', `${base}/asset-roles/manual`)).status).toBe(409);
    expect((await call('DELETE', `${base}/asset-roles/detail`)).status).toBe(200);
  });

  const patchRole = (code: string, body: Record<string, unknown>) =>
    call('PATCH', `${base}/asset-roles/${code}`, body);

  const roleNamed = async (code: string) => {
    const roles = (await (await call('GET', `${base}/asset-roles`)).json()) as { code: string }[];
    return roles.find(role => role.code === code);
  };

  const expectRefused = async (code: string, body: Record<string, unknown>, status: number) => {
    const before = await roleNamed(code);
    const links = await list(mossM.id);
    const response = await patchRole(code, body);
    expect(response.status, await response.clone().text()).toBe(status);
    expect(await roleNamed(code)).toEqual(before);
    expect(await list(mossM.id)).toEqual(links);
  };

  it('keeps the kinds that linked assets have', async () => {
    const chart = await assetNamed('sizes.pdf', 'document');
    await linked(model.id, chart.id, 'size_chart');

    await expectRefused('size_chart', { kinds: ['image'] }, 409);
    expect((await patchRole('size_chart', { kinds: ['document'] })).status).toBe(200);
  });

  it('keeps the kinds that a role demoting to it takes', async () => {
    await expectRefused('gallery', { kinds: ['video'] }, 400);
    expect((await patchRole('gallery', { kinds: ['image', 'video'] })).status).toBe(200);
  });

  it('allows one link per level only when no record has several', async () => {
    const [one, two] = [await assetNamed('one.jpg'), await assetNamed('two.jpg')];
    await linked(model.id, one.id, 'detail');
    await linked(model.id, two.id, 'detail');

    await expectRefused('detail', { single: true }, 409);

    // One link each on different levels is one per level
    await linked(model.id, one.id, 'swatch');
    await linked(mossM.id, two.id, 'swatch');
    expect((await patchRole('swatch', { single: true })).status).toBe(200);
    expect((await has(mossM.id)).filter(entry => entry.startsWith('swatch'))).toEqual([
      'swatch:two.jpg'
    ]);
  });

  it('refuses one link per level for a role that another demotes to', async () => {
    await expectRefused('gallery', { single: true }, 400);
  });

  it('does not hold back other changes of a role that has several links', async () => {
    const [one, two] = [await assetNamed('one.jpg'), await assetNamed('two.jpg')];
    await linked(model.id, one.id, 'gallery');
    await linked(model.id, two.id, 'gallery');

    expect((await patchRole('gallery', { label: 'Pictures' })).status).toBe(200);
  });

  it('lets only those who edit the schema change roles', async () => {
    const editor = await userWith('editor', [{ role: 'editor' }]);
    expect((await call('GET', `${base}/asset-roles`, undefined, editor)).status).toBe(200);
    expect(
      (
        await call(
          'POST',
          `${base}/asset-roles`,
          { code: 'x', label: 'X', kinds: ['image'] },
          editor
        )
      ).status
    ).toBe(403);
  });
});

describe('linking assets', () => {
  it('shows the main image with a thumbnail in the record list', async () => {
    const withThumbnail = { ...(await assetNamed('main.jpg')), has_thumbnail: true };
    await db.assets.updateAsset(withThumbnail);
    const without = await assetNamed('plain.jpg');
    const search = async () => {
      const response = await call('GET', `${base}/entities/search?entity_type_id=${typeId}`);
      expect(response.status).toBe(200);
      return (
        (await response.json()) as { items: { entity: { id: string }; main_image?: unknown }[] }
      ).items;
    };
    expect((await search())[0]?.main_image).toBeUndefined();

    await linked(model.id, without.id, 'main');
    expect((await search())[0]?.main_image).toBeUndefined();

    await db.assetLinks.deleteLink(
      'default',
      (await db.assetLinks.listLinks('default', [model.id]))[0]!.id
    );
    await linked(model.id, withThumbnail.id, 'gallery');
    expect((await search())[0]?.main_image).toBeUndefined();

    await linked(model.id, withThumbnail.id, 'main');
    expect((await search())[0]?.main_image).toMatchObject({ asset_id: withThumbnail.id });
  });

  it('links an asset in a role and lists it, last in the role', async () => {
    const front = await assetNamed('front.jpg');
    const back = await assetNamed('back.jpg');
    await linked(moss.id, front.id, 'gallery');
    await linked(moss.id, back.id, 'gallery');
    expect(await list(moss.id)).toMatchObject([
      {
        asset: { name: 'front.jpg', usage_count: 1 },
        role: 'gallery',
        sort_order: 0,
        depth: 0
      },
      {
        asset: { name: 'back.jpg' },
        role: 'gallery',
        sort_order: 1,
        inherited: false
      }
    ]);
  });

  it('checks the role, the kind of asset, and links once per role', async () => {
    const front = await assetNamed('front.jpg');
    const teaser = await assetNamed('teaser.mp4', 'video');
    expect((await link(model.id, front.id, 'nope')).status).toBe(404);
    expect((await link(model.id, 'nope', 'gallery')).status).toBe(404);
    expect((await link(model.id, teaser.id, 'gallery')).status).toBe(400);
    expect((await link('nope', front.id, 'gallery')).status).toBe(404);
    await linked(model.id, front.id, 'gallery');
    expect((await link(model.id, front.id, 'gallery')).status).toBe(409);
    // The same asset can have another role, on the same or another record
    await linked(model.id, front.id, 'detail');
    await linked(black.id, front.id, 'gallery');
  });

  it('inherits links down the tree and not sideways', async () => {
    const chart = await assetNamed('sizes.pdf', 'document');
    const front = await assetNamed('front.jpg');
    await linked(model.id, chart.id, 'size_chart');
    await linked(moss.id, front.id, 'gallery');

    expect(await list(mossM.id)).toMatchObject([
      {
        asset: { name: 'front.jpg' },
        depth: 1,
        inherited: true,
        entity_id: moss.id
      },
      {
        asset: { name: 'sizes.pdf' },
        depth: 2,
        inherited: true,
        entity_id: model.id
      }
    ]);
    expect(await has(black.id)).toEqual(['size_chart:sizes.pdf']);
    expect(await has(model.id)).toEqual(['size_chart:sizes.pdf']);
  });

  it('moves a link to another role, last in it', async () => {
    const front = await assetNamed('front.jpg');
    const back = await assetNamed('back.jpg');
    const first = await linked(moss.id, front.id, 'gallery');
    await linked(moss.id, back.id, 'detail');
    const moved = await call('PATCH', `${entityAssets}/${moss.id}/assets/${first.id}`, {
      role: 'detail'
    });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ role: 'detail', sort_order: 1 });
    // Another record's link is not found through this record
    expect(
      (
        await call('PATCH', `${entityAssets}/${black.id}/assets/${first.id}`, {
          role: 'gallery'
        })
      ).status
    ).toBe(404);
    const teaser = await assetNamed('teaser.mp4', 'video');
    const video = await linked(moss.id, teaser.id, 'product_video');
    expect(
      (
        await call('PATCH', `${entityAssets}/${moss.id}/assets/${video.id}`, {
          role: 'main'
        })
      ).status
    ).toBe(400);
  });

  it('unlinks, and keeps the asset', async () => {
    const front = await assetNamed('front.jpg');
    const created = await linked(moss.id, front.id, 'gallery');
    expect((await call('DELETE', `${entityAssets}/${moss.id}/assets/${created.id}`)).status).toBe(
      200
    );
    expect(await list(moss.id)).toEqual([]);
    expect(await db.assets.getAsset('default', front.id)).not.toBeNull();
    expect((await call('DELETE', `${entityAssets}/${moss.id}/assets/${created.id}`)).status).toBe(
      404
    );
  });

  it('orders the links of a role', async () => {
    const [a, b, c] = [
      await assetNamed('a.jpg'),
      await assetNamed('b.jpg'),
      await assetNamed('c.jpg')
    ];
    const links = [
      await linked(moss.id, a.id, 'gallery'),
      await linked(moss.id, b.id, 'gallery'),
      await linked(moss.id, c.id, 'gallery')
    ];
    const order = (ids: string[]) =>
      call('PUT', `${entityAssets}/${moss.id}/asset-order`, {
        role: 'gallery',
        links: ids
      });
    expect((await order([links[2]!.id, links[0]!.id, links[1]!.id])).status).toBe(200);
    expect(await has(moss.id)).toEqual(['gallery:c.jpg', 'gallery:a.jpg', 'gallery:b.jpg']);
    // Every link of the role, once each
    expect((await order([links[0]!.id, links[1]!.id])).status).toBe(400);
    expect((await order([links[0]!.id, links[0]!.id, links[1]!.id])).status).toBe(400);
  });
});

describe('linking by file name', () => {
  beforeEach(async () => {
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: model.id,
      system: 'sku',
      id: 'SKU1',
      created_at: now
    });
  });

  const preview = async (names: string[], cookie = admin) => {
    const response = await call(
      'POST',
      `${base}/asset-links/preview`,
      { system: 'sku', default_role: 'gallery', names },
      cookie
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json();
  };

  it('previews what each name matches', async () => {
    const front = await assetNamed('SKU1_main.jpg');
    await linked(model.id, front.id, 'main');
    expect(
      await preview([
        'SKU1.jpg',
        'SKU1_main.jpg',
        'SKU1_banner.jpg',
        'SKU1_main.pdf',
        'SKU1.docx',
        'NOPE_main.jpg'
      ])
    ).toMatchObject([
      { entity_id: model.id, role: 'gallery', status: 'ok' },
      { role: 'main', status: 'already_linked' },
      { entity_id: model.id, role: null, status: 'unknown_role' },
      { status: 'role_kind_mismatch' },
      { status: 'unsupported_type' },
      { entity_id: null, status: 'unknown_record' }
    ]);
  });

  it('links what it can and reports the rest, keeping history', async () => {
    const front = await assetNamed('front.jpg');
    const back = await assetNamed('back.jpg');
    const item = (asset_id: string, role: string, entity_id = model.id) => ({
      asset_id,
      entity_id,
      role
    });
    const response = await call('POST', `${base}/asset-links`, {
      items: [
        item(front.id, 'main'),
        item(back.id, 'main'),
        item(back.id, 'gallery'),
        item(back.id, 'gallery'),
        item(randomUUID(), 'gallery'),
        item(front.id, 'gallery', randomUUID())
      ]
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(((await response.json()) as { status: string }[]).map(result => result.status)).toEqual([
      'linked',
      'error',
      'linked',
      'already_linked',
      'error',
      'error'
    ]);
    expect(await has(model.id)).toEqual(['main:front.jpg', 'gallery:back.jpg']);
    const history = await call('GET', `${base}/entities/${model.id}/history`);
    // The request is one version of the record, holding both links
    expect(await history.json()).toMatchObject({ items: [{ change_count: 2 }, {}] });
  });

  it('is for those who may edit the record', async () => {
    const viewer = await userWith('viewer', [{ role: 'viewer' }]);
    const response = await call(
      'POST',
      `${base}/asset-links`,
      { items: [{ asset_id: randomUUID(), entity_id: model.id, role: 'main' }] },
      viewer
    );
    expect(response.status).toBe(403);
  });
});

describe('main image', () => {
  it('lets a new main image take the place of the old, which moves to the gallery', async () => {
    const old = await assetNamed('old.jpg');
    const fresh = await assetNamed('fresh.jpg');
    await linked(moss.id, old.id, 'main');
    await linked(moss.id, fresh.id, 'main');
    expect(await has(moss.id)).toEqual(['main:fresh.jpg', 'gallery:old.jpg']);
  });

  it('unlinks the old main image when it cannot move to the gallery', async () => {
    const old = await assetNamed('old.jpg');
    const fresh = await assetNamed('fresh.jpg');
    await linked(moss.id, old.id, 'gallery');
    await linked(moss.id, old.id, 'main');
    // The old one is in the gallery already, so the main image is just replaced
    await linked(moss.id, fresh.id, 'main');
    expect(await has(moss.id)).toEqual(['main:fresh.jpg', 'gallery:old.jpg']);
    expect((await list(moss.id)).filter(a => a.asset.id === old.id)).toHaveLength(1);
  });

  it('falls back to the nearest ancestor’s main image', async () => {
    const group = await assetNamed('all_colours.jpg');
    const front = await assetNamed('moss_front.jpg');
    await linked(model.id, group.id, 'main');
    expect(await has(black.id)).toEqual(['main:all_colours.jpg']);
    expect(await has(mossM.id)).toEqual(['main:all_colours.jpg']);

    await linked(moss.id, front.id, 'main');
    expect(await has(mossM.id)).toEqual(['main:moss_front.jpg']);
    expect(await has(black.id)).toEqual(['main:all_colours.jpg']);
    // The model’s main image is still listed for the colour, as one that is not used
    expect(await list(moss.id)).toMatchObject([
      { asset: { name: 'moss_front.jpg' }, effective: true },
      {
        asset: { name: 'all_colours.jpg' },
        effective: false,
        hidden_here: false
      }
    ]);
  });
});

describe('hiding inherited assets', () => {
  it('hides for the record and below, shows again, and leaves siblings alone', async () => {
    const lifestyle = await assetNamed('campfire.jpg');
    const created = await linked(model.id, lifestyle.id, 'lifestyle');
    const hidden = `${entityAssets}/${moss.id}/assets/${created.id}/hidden`;

    expect((await call('PUT', hidden)).status).toBe(200);
    expect(await has(moss.id)).toEqual([]);
    expect(await has(mossM.id)).toEqual([]);
    expect(await has(black.id)).toEqual(['lifestyle:campfire.jpg']);
    expect(await list(moss.id)).toMatchObject([{ hidden_here: true, hidden_above: false }]);
    expect(await list(mossM.id)).toMatchObject([{ hidden_here: false, hidden_above: true }]);
    // Hiding twice changes nothing
    expect((await call('PUT', hidden)).status).toBe(200);

    expect((await call('DELETE', hidden)).status).toBe(200);
    expect(await has(mossM.id)).toEqual(['lifestyle:campfire.jpg']);
  });

  it('refuses to hide a record’s own link, or one that is not above it', async () => {
    const front = await assetNamed('front.jpg');
    const own = await linked(moss.id, front.id, 'gallery');
    expect((await call('PUT', `${entityAssets}/${moss.id}/assets/${own.id}/hidden`)).status).toBe(
      400
    );
    expect((await call('PUT', `${entityAssets}/${black.id}/assets/${own.id}/hidden`)).status).toBe(
      400
    );
    expect((await call('PUT', `${entityAssets}/${moss.id}/assets/nope/hidden`)).status).toBe(404);
  });

  it('lets a hidden main image fall through to the next ancestor’s', async () => {
    const group = await assetNamed('all_colours.jpg');
    const front = await assetNamed('moss_front.jpg');
    await linked(model.id, group.id, 'main');
    const colourMain = await linked(moss.id, front.id, 'main');
    await call('PUT', `${entityAssets}/${mossM.id}/assets/${colourMain.id}/hidden`);
    expect(await has(mossM.id)).toEqual(['main:all_colours.jpg']);
  });

  it('drops the hides of a link that is unlinked', async () => {
    const lifestyle = await assetNamed('campfire.jpg');
    const created = await linked(model.id, lifestyle.id, 'lifestyle');
    await call('PUT', `${entityAssets}/${moss.id}/assets/${created.id}/hidden`);
    expect((await call('DELETE', `${entityAssets}/${model.id}/assets/${created.id}`)).status).toBe(
      200
    );
    expect(await db.assetLinks.listHidden('default', [moss.id])).toEqual([]);
  });
});

describe('where an asset is used', () => {
  it('lists the records, levels and roles, and keeps a linked asset from being deleted', async () => {
    const chart = await assetNamed('sizes.pdf', 'document');
    const other = await create(`${base}/entities`, { entity_type_id: typeId });
    await linked(model.id, chart.id, 'size_chart');
    await linked(other.id, chart.id, 'size_chart');
    await linked(moss.id, chart.id, 'certificate');

    const usage = (await (await call('GET', `${base}/assets/${chart.id}/usage`)).json()) as {
      items: {
        entity_id: string;
        entity_type_id: string;
        level: number;
        role: string;
      }[];
      restricted: number;
    };
    expect(usage.restricted).toBe(0);
    expect(usage.items.every(item => item.entity_type_id === typeId)).toBe(true);
    expect(usage.items.map(item => [item.entity_id, item.level, item.role]).toSorted()).toEqual(
      [
        [model.id, 0, 'size_chart'],
        [other.id, 0, 'size_chart'],
        [moss.id, 1, 'certificate']
      ].toSorted()
    );

    expect(
      (
        (await (await call('GET', `${base}/assets/${chart.id}`)).json()) as {
          usage_count: number;
        }
      ).usage_count
    ).toBe(3);
    expect((await call('DELETE', `${base}/assets/${chart.id}`)).status).toBe(409);
    for (const item of await db.assetLinks.listLinksOfAsset('default', chart.id)) {
      await db.assetLinks.deleteLink('default', item.id);
    }
    expect((await call('DELETE', `${base}/assets/${chart.id}`)).status).toBe(200);
  });

  it('sorts the library by most used', async () => {
    const [a, b] = [await assetNamed('a.jpg'), await assetNamed('b.jpg')];
    await linked(model.id, b.id, 'gallery');
    await linked(moss.id, b.id, 'gallery');
    await linked(black.id, a.id, 'gallery');
    const page = (await (await call('GET', `${base}/assets?sort=used`)).json()) as {
      items: { name: string }[];
    };
    expect(page.items.map(item => item.name)).toEqual(['b.jpg', 'a.jpg']);
  });

  it('counts the links on records out of reach rather than listing them', async () => {
    expect(
      (
        await call('POST', `${base}/catalogs`, {
          code: 'sweden',
          label: 'Sweden'
        })
      ).status
    ).toBe(201);
    const limited = await userWith('limited', [{ role: 'editor', catalogs: ['sweden'] }]);
    const front = await assetNamed('front.jpg');
    await linked(model.id, front.id, 'gallery');
    const usage = (await (
      await call('GET', `${base}/assets/${front.id}/usage`, undefined, limited)
    ).json()) as { items: unknown[]; restricted: number };
    expect(usage).toEqual({ items: [], restricted: 1, record_count: 1 });
  });

  it('chooses titles covered by one grant for each record, with its ID as a fallback', async () => {
    await create(`${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
    await create(`${base}/catalogs`, { code: 'norway', label: 'Norway' });
    await create(`${base}/locales`, { code: 'en', label: 'English' });
    await create(`${base}/locales`, { code: 'sv', label: 'Swedish' });
    const copy = await create(`${base}/attribute-groups`, { code: 'copy', label: 'Copy' });
    const tech = await create(`${base}/attribute-groups`, { code: 'tech', label: 'Technical' });
    const type = await create(`${base}/entity-types`, {
      asset_roles: everyDefaultAssetRole(),
      code: 'equipment',
      label: 'Equipment',
      base_group_ids: [copy.id, tech.id]
    });
    const textAttribute = (code: string, group: string, key_attribute: boolean) =>
      create(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group],
        localizable: true,
        key_attribute
      });
    const name = await textAttribute('name', copy.id, true);
    const designation = await textAttribute('designation', tech.id, true);
    const shortName = await textAttribute('short_name', copy.id, false);

    const chart = await assetNamed('specifications.pdf', 'document');
    const recordIn = async (
      catalog: string,
      values: { attribute_id: string; locale: string; value: string }[]
    ) => {
      const { id } = await create(`${base}/entities`, {
        entity_type_id: type.id,
        catalog_codes: [catalog],
        values
      });
      await linked(id, chart.id, 'certificate');
      return id;
    };
    const withShortName = await recordIn('sweden', [
      { attribute_id: name.id, locale: 'en', value: 'Flight jacket' },
      { attribute_id: shortName.id, locale: 'sv', value: 'Jacka' }
    ]);
    const swedishDesignation = await recordIn('sweden', [
      { attribute_id: designation.id, locale: 'sv', value: 'Modell A' }
    ]);
    const englishDesignation = await recordIn('sweden', [
      { attribute_id: designation.id, locale: 'en', value: 'Model B' }
    ]);
    const inNorway = await recordIn('norway', [
      { attribute_id: designation.id, locale: 'en', value: 'Model C' },
      { attribute_id: shortName.id, locale: 'sv', value: 'Byxa' }
    ]);
    await linked(model.id, chart.id, 'certificate');

    const reader = await userWith('scoped-reader', [
      { role: 'viewer', catalogs: ['sweden'], locales: ['sv'], attribute_groups: [copy.id] },
      { role: 'editor', catalogs: ['norway'], locales: ['en'], attribute_groups: [tech.id] }
    ]);
    const otherReader = await userWith('other-reader', [
      { role: 'viewer', catalogs: ['sweden'], locales: ['en'], attribute_groups: [tech.id] },
      { role: 'editor', catalogs: ['norway'], locales: ['sv'], attribute_groups: [copy.id] }
    ]);
    const titles = async (cookie: string, restricted: number) => {
      const response = await call('GET', `${base}/assets/${chart.id}/usage`, undefined, cookie);
      expect(response.status).toBe(200);
      const usage = (await response.json()) as { items: AssetUsage[]; restricted: number };
      expect(usage.restricted).toBe(restricted);
      return Object.fromEntries(usage.items.map(item => [item.entity_id, item.title]));
    };

    // The three key titles in Sweden fail this reader's locale, group, and catalog checks, respectively.
    expect(await titles(reader, 1)).toEqual({
      [withShortName]: 'Jacka',
      [swedishDesignation]: swedishDesignation,
      [englishDesignation]: englishDesignation,
      [inNorway]: 'Model C'
    });
    expect(await titles(otherReader, 1)).toEqual({
      [withShortName]: withShortName,
      [swedishDesignation]: swedishDesignation,
      [englishDesignation]: 'Model B',
      [inNorway]: 'Byxa'
    });
    expect(await titles(admin, 0)).toEqual({
      [withShortName]: 'Flight jacket',
      [swedishDesignation]: 'Modell A',
      [englishDesignation]: 'Model B',
      [inNorway]: 'Model C',
      [model.id]: model.id
    });
  });
});

describe('access', () => {
  it('lets viewers read but not change, and hides records out of reach', async () => {
    expect(
      (
        await call('POST', `${base}/catalogs`, {
          code: 'sweden',
          label: 'Sweden'
        })
      ).status
    ).toBe(201);
    const viewer = await userWith('viewer', [{ role: 'viewer' }]);
    const limited = await userWith('limited', [{ role: 'editor', catalogs: ['sweden'] }]);
    const front = await assetNamed('front.jpg');
    const created = await linked(model.id, front.id, 'gallery');

    expect(await list(model.id, viewer)).toHaveLength(1);
    expect((await link(model.id, front.id, 'detail', viewer)).status).toBe(403);
    expect(
      (await call('DELETE', `${entityAssets}/${model.id}/assets/${created.id}`, undefined, viewer))
        .status
    ).toBe(403);

    // A record in no catalog of theirs is not found for them
    expect(
      (await call('GET', `${entityAssets}/${model.id}/assets`, undefined, limited)).status
    ).toBe(404);
    expect((await link(model.id, front.id, 'detail', limited)).status).toBe(404);
  });
});

describe('history and events', () => {
  const versions = async (entityId: string) =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/history`)).json()) as {
        items: { sequence: number }[];
      }
    ).items;

  const changesOf = async (entityId: string, sequence: number) =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/history/${sequence}`)).json()) as {
        changes: { kind: string; old_value: unknown; new_value: unknown }[];
      }
    ).changes;

  it('records linking, moving, hiding and unlinking on the record they change', async () => {
    const lifestyle = await assetNamed('campfire.jpg');
    const created = await linked(model.id, lifestyle.id, 'lifestyle');
    const [linkVersion] = await versions(model.id);
    expect(await changesOf(model.id, linkVersion!.sequence)).toEqual([
      expect.objectContaining({
        kind: 'asset',
        old_value: null,
        new_value: {
          asset_id: lifestyle.id,
          asset_name: 'campfire.jpg',
          role: 'lifestyle',
          sort_order: 0,
          channels: []
        }
      })
    ]);

    await call('PUT', `${entityAssets}/${moss.id}/assets/${created.id}/hidden`);
    const [hideVersion] = await versions(moss.id);
    expect(await changesOf(moss.id, hideVersion!.sequence)).toEqual([
      expect.objectContaining({
        kind: 'asset_hidden',
        old_value: null,
        new_value: {
          asset_id: lifestyle.id,
          asset_name: 'campfire.jpg',
          role: 'lifestyle',
          linked_on: model.id
        }
      })
    ]);

    // Unlinking is a change of the record that had the link and of the one that hid it
    await call('DELETE', `${entityAssets}/${model.id}/assets/${created.id}`);
    const [unlinkVersion] = await versions(model.id);
    expect(await changesOf(model.id, unlinkVersion!.sequence)).toEqual([
      expect.objectContaining({ kind: 'asset', new_value: null })
    ]);
    const [showVersion] = await versions(moss.id);
    expect(showVersion!.sequence).toBe(unlinkVersion!.sequence);
    expect(await changesOf(moss.id, showVersion!.sequence)).toEqual([
      expect.objectContaining({ kind: 'asset_hidden', new_value: null })
    ]);
  });

  it('writes one version for a main image that takes another’s place', async () => {
    const old = await assetNamed('old.jpg');
    const fresh = await assetNamed('fresh.jpg');
    await linked(moss.id, old.id, 'main');
    await linked(moss.id, fresh.id, 'main');
    const [latest] = await versions(moss.id);
    expect((await changesOf(moss.id, latest!.sequence)).map(change => change.kind)).toEqual([
      'asset',
      'asset'
    ]);
  });

  it('emits change events for links and hides', async () => {
    const lifestyle = await assetNamed('campfire.jpg');
    const created = await linked(model.id, lifestyle.id, 'lifestyle');
    await call('PUT', `${entityAssets}/${moss.id}/assets/${created.id}/hidden`);
    const response = await call('GET', `${base}/events?topics=records`);
    expect(response.status).toBe(200);
    const { events } = (await response.json()) as {
      events: {
        type: string;
        subject: { id: string };
        changes: { kind: string }[];
      }[];
    };
    const mine = events.filter(event => [model.id, moss.id].includes(event.subject.id));
    expect(mine.map(event => [event.type, event.subject.id, event.changes[0]?.kind])).toEqual(
      expect.arrayContaining([
        ['record.updated', model.id, 'asset'],
        ['record.updated', moss.id, 'asset_hidden']
      ])
    );
  });

  it('restores an earlier version of the links and hides of a record', async () => {
    const front = await assetNamed('front.jpg');
    const lifestyle = await assetNamed('campfire.jpg');
    const inherited = await linked(model.id, lifestyle.id, 'lifestyle');
    const own = await linked(moss.id, front.id, 'gallery');
    const [before] = await versions(moss.id);

    await call('PUT', `${entityAssets}/${moss.id}/assets/${inherited.id}/hidden`);
    await call('DELETE', `${entityAssets}/${moss.id}/assets/${own.id}`);
    expect(await has(moss.id)).toEqual([]);

    const restored = await call(
      'POST',
      `${base}/entities/${moss.id}/history/${before!.sequence}/restore`
    );
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await has(moss.id)).toEqual(['gallery:front.jpg', 'lifestyle:campfire.jpg']);
  });
});

describe('deleting a record', () => {
  it('takes its links and hides with it', async () => {
    const front = await assetNamed('front.jpg');
    const lifestyle = await assetNamed('campfire.jpg');
    const inherited = await linked(model.id, lifestyle.id, 'lifestyle');
    await linked(mossM.id, front.id, 'gallery');
    await call('PUT', `${entityAssets}/${mossM.id}/assets/${inherited.id}/hidden`);
    expect((await call('DELETE', `${base}/entities/${mossM.id}`)).status).toBe(200);
    expect(await db.assetLinks.listLinks('default', [mossM.id])).toEqual([]);
    expect(await db.assetLinks.listHidden('default', [mossM.id])).toEqual([]);
    expect((await db.assets.getAsset('default', front.id))!.usage_count).toBe(0);
  });
});

describe('merging duplicate assets', () => {
  const merge = (id: string, into: string, headers: Record<string, string> = { cookie: admin }) =>
    request('POST', `${base}/assets/${id}/merge`, headers, { into });

  const addToCatalog = async (entityId: string, catalog: string) => {
    const response = await call('POST', `${entityAssets}/${entityId}/catalogs`, {
      catalog_code: catalog
    });
    expect(response.status, await response.clone().text()).toBe(200);
  };

  it('moves the links of the duplicate to the original, dropping those it has already', async () => {
    const original = await assetNamed('front.jpg');
    const copy = await assetNamed('front copy.jpg');
    await db.assets.updateAsset({ ...(await rowOf(copy.id)), tags: ['moss'] });
    await linked(model.id, original.id, 'gallery');
    const duplicateOnModel = await linked(model.id, copy.id, 'gallery');
    expect(
      (await call('PUT', `${entityAssets}/${moss.id}/assets/${duplicateOnModel.id}/hidden`)).status
    ).toBe(200);
    const onMoss = await linked(moss.id, copy.id, 'detail');
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv',
      label: 'Swedish',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    await db.assetLinks.setAlt({
      workspace_id: 'default',
      link_id: onMoss.id,
      locale: 'sv',
      text: 'Mossa',
      updated_by: null,
      updated_at: now
    });

    const response = await merge(copy.id, original.id);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      id: original.id,
      tags: ['moss'],
      usage_count: 2
    });
    expect(await db.assets.getAsset('default', copy.id)).toBeNull();
    expect(await has(model.id)).toEqual(['gallery:front.jpg']);
    expect(await db.assetLinks.getLink('default', duplicateOnModel.id)).toBeNull();
    expect(await db.assetLinks.listHidden('default', [moss.id])).toEqual([]);
    // The link keeps its identity, so its alt text stays with it
    expect(await db.assetLinks.getLink('default', onMoss.id)).toMatchObject({
      asset_id: original.id
    });
    expect(await db.assetLinks.listAlt('default', [onMoss.id])).toHaveLength(1);
  });

  it('moves the language versions that the original lacks, with their names', async () => {
    const original = await assetNamed('manual.pdf', 'document');
    const copy = await assetNamed('manual copy.pdf', 'document');
    for (const code of ['en', 'sv']) {
      await db.locales.createLocale({
        workspace_id: 'default',
        code,
        label: code,
        fallback_code: null,
        enabled: true,
        created_at: now
      });
    }
    const version = async (assetId: string, locale: string, name: string) => {
      const file_key = randomUUID();
      await storage.write(
        'default',
        LOCALE_FILE_SCOPE,
        file_key,
        streamOf(new TextEncoder().encode(name))
      );
      await db.assets.putLocaleFile({
        workspace_id: 'default',
        id: randomUUID(),
        asset_id: assetId,
        purpose: 'version',
        locale,
        name,
        file_key,
        content_type: 'application/pdf',
        size: 10,
        sha256: 'b'.repeat(64),
        created_by: null,
        created_at: now
      });
      return file_key;
    };
    const kept = await version(original.id, 'en', 'care.pdf');
    const dropped = await version(copy.id, 'en', 'care copy.pdf');
    const moved = await version(copy.id, 'sv', 'skötsel.pdf');

    const response = await merge(copy.id, original.id);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      locale_files: [
        { locale: 'en', name: 'care.pdf' },
        { locale: 'sv', name: 'skötsel.pdf' }
      ]
    });
    expect(
      (await db.assets.listLocaleFiles('default', [original.id])).map(file => file.file_key)
    ).toEqual([kept, moved]);
    const bytes = await bytesOf(await storage.read('default', LOCALE_FILE_SCOPE, moved));
    expect(new TextDecoder().decode(bytes)).toBe('skötsel.pdf');
    expect(await storage.exists('default', LOCALE_FILE_SCOPE, kept)).toBe(true);
    expect(await storage.exists('default', LOCALE_FILE_SCOPE, dropped)).toBe(false);
  });

  it.each([
    { caller: 'scoped session', deniedStatus: 403 },
    { caller: 'scoped token', deniedStatus: 404 }
  ])(
    'merges with a $caller only when every affected record is editable',
    async ({ caller, deniedStatus }) => {
      const workspace = 'default';
      await create(`${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
      await create(`${base}/catalogs`, { code: 'norway', label: 'Norway' });
      const outside = await create(`${base}/entities`, { entity_type_id: typeId });
      await addToCatalog(model.id, 'sweden');
      await addToCatalog(outside.id, 'norway');

      const headers: Record<string, string> = {};
      if (caller === 'scoped session') {
        headers['cookie'] = await userWith('limited', [
          { role: 'editor', catalogs: ['sweden'] },
          { role: 'viewer' }
        ]);
      } else {
        const owner = await userWith('owner', [{ role: 'editor' }]);
        const tokenResponse = await call(
          'POST',
          '/auth/tokens',
          {
            name: 'Sweden editor',
            workspace,
            capabilities: ['workspace.view', 'data.view', 'data.edit'],
            catalogs: ['sweden']
          },
          owner
        );
        expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(201);
        const { token } = (await tokenResponse.json()) as { token: string };
        headers['authorization'] = `Bearer ${token}`;
      }

      const original = await assetNamed('front.jpg');
      const copy = await assetNamed('front copy.jpg');
      await db.assets.updateAsset({ ...copy, tags: ['copy'] });
      const originalBytes = new Uint8Array([1]);
      const copyBytes = new Uint8Array([2]);
      await storage.write(workspace, ASSET_SCOPE, original.file_key, streamOf(originalBytes));
      await storage.write(workspace, ASSET_SCOPE, copy.file_key, streamOf(copyBytes));
      const movedLink = await linked(moss.id, copy.id, 'detail');
      await linked(outside.id, original.id, 'gallery');
      const droppedLink = await linked(outside.id, copy.id, 'gallery');

      const snapshot = async () => ({
        original: await db.assets.getAsset(workspace, original.id),
        copy: await db.assets.getAsset(workspace, copy.id),
        links: await db.assetLinks.listLinks(workspace, [moss.id, outside.id]),
        head: await db.events.headSequence(workspace),
        originalFile: await bytesOf(await storage.read(workspace, ASSET_SCOPE, original.file_key)),
        copyFile: await bytesOf(await storage.read(workspace, ASSET_SCOPE, copy.file_key))
      });
      const before = await snapshot();
      const denied = await merge(copy.id, original.id, headers);
      expect(denied.status, await denied.clone().text()).toBe(deniedStatus);
      expect(await snapshot()).toEqual(before);

      await addToCatalog(outside.id, 'sweden');
      const allowed = await merge(copy.id, original.id, headers);
      expect(allowed.status, await allowed.clone().text()).toBe(200);
      expect(await allowed.json()).toMatchObject({
        id: original.id,
        tags: ['copy'],
        usage_count: 2
      });
      expect(await db.assetLinks.getLink(workspace, movedLink.id)).toMatchObject({
        asset_id: original.id
      });
      expect(await db.assetLinks.getLink(workspace, droppedLink.id)).toBeNull();
      expect(await db.assets.getAsset(workspace, copy.id)).toBeNull();
      expect(await storage.exists(workspace, ASSET_SCOPE, copy.file_key)).toBe(false);
    }
  );

  it('checks a variant whose hide setting would be removed after it moved outside the edit scope', async () => {
    await create(`${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
    await addToCatalog(model.id, 'sweden');
    const limited = await userWith('limited', [{ role: 'editor', catalogs: ['sweden'] }]);
    const outside = await create(`${base}/entities`, {
      entity_type_id: typeId,
      variant_definition_id: model['variant_definition_id']
    });

    const original = await assetNamed('front.jpg');
    const copy = await assetNamed('front copy.jpg');
    await linked(model.id, original.id, 'gallery');
    const droppedLink = await linked(model.id, copy.id, 'gallery');
    expect(
      (await call('PUT', `${entityAssets}/${black.id}/assets/${droppedLink.id}/hidden`)).status
    ).toBe(200);
    const moved = await call('POST', `${entityAssets}/${black.id}/move`, { parent_id: outside.id });
    expect(moved.status, await moved.clone().text()).toBe(200);

    const denied = await merge(copy.id, original.id, { cookie: limited });
    expect(denied.status, await denied.clone().text()).toBe(404);
    expect(await db.assetLinks.listHiddenOfLink('default', droppedLink.id)).toMatchObject([
      { entity_id: black.id }
    ]);
    expect(await db.assetLinks.getLink('default', droppedLink.id)).toMatchObject({
      asset_id: copy.id
    });
  });

  /** A record with a duplicate linked, merged into its original after the returned version. */
  const mergedAfterVersion = async () => {
    const original = await assetNamed('front.jpg');
    const copy = await assetNamed('front copy.jpg');
    const onMoss = await linked(moss.id, copy.id, 'gallery');
    const [before] = await versionsOf(moss.id);
    expect((await merge(copy.id, original.id)).status).toBe(200);
    return { original, copy, onMoss, before: before!.sequence };
  };

  const versionsOf = async (entityId: string) =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/history`)).json()) as {
        items: { sequence: number }[];
      }
    ).items;

  const restore = (entityId: string, sequence: number) =>
    call('POST', `${base}/entities/${entityId}/history/${sequence}/restore`);

  it('refuses to restore a link to a merged asset, changing nothing', async () => {
    const { original, onMoss, before } = await mergedAfterVersion();
    const lifestyle = await assetNamed('campfire.jpg');
    await linked(moss.id, lifestyle.id, 'lifestyle');
    const versions = await versionsOf(moss.id);

    const restored = await restore(moss.id, before);

    expect(restored.status, await restored.clone().text()).toBe(400);
    expect(await restored.json()).toMatchObject({
      message: 'An asset the record was linked to no longer exists'
    });
    expect(await db.assetLinks.getLink('default', onMoss.id)).toMatchObject({
      asset_id: original.id
    });
    expect(await has(moss.id)).toEqual(['gallery:front.jpg', 'lifestyle:campfire.jpg']);
    expect(await versionsOf(moss.id)).toEqual(versions);
  });

  it('restores a link to the asset it had when that asset is available', async () => {
    const { original, copy, onMoss, before } = await mergedAfterVersion();
    // Nothing brings a merged asset back yet, so put it back directly
    await db.assets.createAsset(copy);

    const restored = await restore(moss.id, before);

    expect(restored.status, await restored.clone().text()).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };
    expect(await db.assetLinks.getLink('default', onMoss.id)).toMatchObject({ asset_id: copy.id });
    const version = await call('GET', `${base}/entities/${moss.id}/history/${sequence}`);
    expect(await version.json()).toMatchObject({
      changes: [
        {
          kind: 'asset',
          target_key: onMoss.id,
          old_value: { asset_id: original.id, asset_name: 'front.jpg' },
          new_value: { asset_id: copy.id, asset_name: 'front copy.jpg' }
        }
      ]
    });
  });

  it('refuses to merge an asset into itself or into another kind, or an unknown asset', async () => {
    const image = await assetNamed('front.jpg');
    const document = await assetNamed('manual.pdf', 'document');

    expect((await merge(image.id, image.id)).status).toBe(400);
    expect((await merge(image.id, document.id)).status).toBe(400);
    expect((await merge(image.id, randomUUID())).status).toBe(404);
    expect((await merge(randomUUID(), image.id)).status).toBe(404);
  });
});

const rowOf = async (id: string) => {
  const {
    created_by_name: _,
    usage_count: __,
    duplicate_of_name: ___,
    ...row
  } = (await db.assets.getAsset('default', id))!;
  return row;
};

describe('asset roles of the entity type', () => {
  type Allowed = { role: string; kinds: string[] | null }[] | null;
  const typePath = `${base}/entity-types`;
  const allow = async (asset_roles: Allowed) => {
    const response = await call('PATCH', `${typePath}/${typeId}`, { asset_roles });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as { asset_roles: Allowed; warnings?: string[] };
  };
  const messageOf = async (response: Response, status = 400) => {
    expect(response.status, await response.clone().text()).toBe(status);
    return ((await response.json()) as { message: string }).message;
  };
  const review = async (query = '') => {
    const response = await call('GET', `${typePath}/${typeId}/disallowed-asset-links${query}`);
    expect(response.status).toBe(200);
    return (await response.json()) as { items: Json[]; total: number; restricted: number };
  };
  const only = (...codes: string[]) => codes.map(role => ({ role, kinds: null }));

  it('starts a new type without roles, and validates those given', async () => {
    const brand = await create(typePath, { code: 'brand', label: 'Brand' });
    expect(brand['asset_roles']).toEqual([]);
    const record = await create(`${base}/entities`, { entity_type_id: brand.id });
    const front = await assetNamed('front.jpg');
    expect(await messageOf(await link(record.id, front.id, 'main'))).toContain("role 'main'");

    const patch = (asset_roles: unknown) =>
      call('PATCH', `${typePath}/${brand.id}`, { asset_roles });
    expect(await messageOf(await patch(only('nope')))).toContain("'nope' not found");
    expect(await messageOf(await patch(only('main', 'main')))).toContain('more than once');
    expect(await messageOf(await patch([{ role: 'main', kinds: ['video'] }]))).toContain('video');
    expect((await patch([{ role: 'main', kinds: [] }])).status).toBe(400);
    expect((await patch(only('main'))).status).toBe(200);
    await linked(record.id, front.id, 'main');
  });

  it('refuses links and moves the type does not accept, on variants too', async () => {
    await allow([...only('gallery'), { role: 'size_chart', kinds: ['document'] }]);
    const image = await assetNamed('sizes.jpg');
    const document = await assetNamed('sizes.pdf', 'document');
    for (const record of [model, mossM]) {
      expect(await messageOf(await link(record.id, image.id, 'detail'))).toContain("'detail'");
      expect(await messageOf(await link(record.id, image.id, 'size_chart'))).toContain('image');
    }
    await linked(mossM.id, document.id, 'size_chart');
    const own = await linked(mossM.id, image.id, 'gallery');
    const move = (role: string) =>
      call('PATCH', `${entityAssets}/${mossM.id}/assets/${own.id}`, { role });
    expect(await messageOf(await move('detail'))).toContain("'detail'");
    expect(await messageOf(await move('size_chart'))).toContain('image');
  });

  it('previews and links files by the roles of each record', async () => {
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: model.id,
      system: 'sku',
      id: 'SKU1',
      created_at: now
    });
    await allow([...only('gallery'), { role: 'size_chart', kinds: ['document'] }]);
    const preview = await call('POST', `${base}/asset-links/preview`, {
      system: 'sku',
      names: ['SKU1_gallery.jpg', 'SKU1_main.jpg', 'SKU1_size_chart.jpg']
    });
    expect(await preview.json()).toMatchObject([
      { status: 'ok', entity_type_id: typeId },
      { status: 'role_not_allowed', role: 'main' },
      { status: 'role_kind_mismatch' }
    ]);
    const { id: asset_id } = await assetNamed('front.jpg');
    const response = await call('POST', `${base}/asset-links`, {
      items: ['main', 'size_chart', 'gallery'].map(role => ({
        asset_id,
        entity_id: model.id,
        role
      }))
    });
    expect(await response.json()).toMatchObject([
      { status: 'error' },
      { status: 'error' },
      { status: 'linked' }
    ]);
  });

  it('keeps the links there are, flags them and lists them for review', async () => {
    const front = await linked(model.id, (await assetNamed('front.jpg')).id, 'main');
    const chart = await linked(moss.id, (await assetNamed('sizes.jpg')).id, 'size_chart');
    await linked(moss.id, (await assetNamed('back.jpg')).id, 'gallery');
    expect(await review()).toEqual({ items: [], total: 0, restricted: 0 });

    await allow([...only('gallery'), { role: 'size_chart', kinds: ['document'] }]);
    expect(await has(moss.id)).toEqual(
      expect.arrayContaining(['main:front.jpg', 'size_chart:sizes.jpg', 'gallery:back.jpg'])
    );
    expect(
      Object.fromEntries((await list(moss.id)).map(item => [item.role, item.allowed]))
    ).toEqual({ main: false, size_chart: false, gallery: true });
    const { items, total } = await review();
    expect(total).toBe(2);
    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ link_id: front.id, asset_name: 'front.jpg', kind: 'image' }),
        expect.objectContaining({ link_id: chart.id, entity_id: moss.id, role: 'size_chart' })
      ])
    );
    expect(await review('?limit=1&offset=1')).toMatchObject({ items: [items[1]], total: 2 });

    // Linking what is linked already is no news, and the link can move to a role that fits
    const again = await call('POST', `${base}/asset-links`, {
      items: [{ asset_id: front['asset_id'], entity_id: model.id, role: 'main' }]
    });
    expect(await again.json()).toMatchObject([{ status: 'already_linked' }]);
    const moved = await call('PATCH', `${entityAssets}/${model.id}/assets/${front.id}`, {
      role: 'gallery'
    });
    expect(moved.status).toBe(200);
    expect((await review()).total).toBe(1);
  });

  it('counts the links to review on records out of reach', async () => {
    await create(`${base}/catalogs`, { code: 'closed', label: 'Closed' });
    await linked(model.id, (await assetNamed('front.jpg')).id, 'main');
    await allow([]);
    const scoped = await userWith('scoped', [{ role: 'viewer', catalogs: ['closed'] }]);
    const response = await call(
      'GET',
      `${typePath}/${typeId}/disallowed-asset-links`,
      undefined,
      scoped
    );
    expect(await response.json()).toEqual({ items: [], total: 1, restricted: 1 });
  });

  it('unlinks a replaced main image when the type does not accept the gallery', async () => {
    await allow(only('main'));
    await linked(model.id, (await assetNamed('old.jpg')).id, 'main');
    await linked(model.id, (await assetNamed('new.jpg')).id, 'main');
    expect(await has(model.id)).toEqual(['main:new.jpg']);
  });

  it('refuses a proposal and a restore that would make such a link', async () => {
    const front = await assetNamed('front.jpg');
    const own = await linked(moss.id, front.id, 'detail');
    const history = await call('GET', `${base}/entities/${moss.id}/history`);
    const { items } = (await history.json()) as { items: { sequence: number }[] };
    await call('DELETE', `${entityAssets}/${moss.id}/assets/${own.id}`);
    const proposal = {
      entity_id: moss.id,
      title: 'Link',
      structural_changes: [
        {
          kind: 'asset.link',
          entity_id: moss.id,
          link_id: randomUUID(),
          asset_id: front.id,
          role: 'detail'
        }
      ],
      submit: true
    };
    const request = await create(`${base}/change-requests`, proposal);
    await allow(only('gallery'));
    const proposed = await call('POST', `${base}/change-requests`, proposal);
    expect(await messageOf(proposed)).toContain("'detail'");

    const approved = await call('POST', `${base}/change-requests/${request.id}/approve`, {});
    // Approving calls every change that can no longer be made stale
    expect(approved.status).toBe(409);
    const restored = await call(
      'POST',
      `${base}/entities/${moss.id}/history/${items[0]!.sequence}/restore`
    );
    expect(restored.status).toBeGreaterThanOrEqual(400);
    expect(await restored.text()).toContain("'detail'");
    expect(await list(moss.id)).toEqual([]);
  });

  it('follows roles that are deleted or take fewer kinds', async () => {
    await allow([
      ...only('gallery', 'swatch'),
      { role: 'size_chart', kinds: ['image'] },
      { role: 'main', kinds: ['image'] }
    ]);
    expect((await call('DELETE', `${base}/asset-roles/swatch`)).status).toBe(200);
    const narrowed = await call('PATCH', `${base}/asset-roles/size_chart`, {
      kinds: ['document']
    });
    expect(narrowed.status).toBe(200);
    const type = await call('GET', `${typePath}/${typeId}`);
    expect(await type.json()).toMatchObject({
      asset_roles: [
        { role: 'gallery', kinds: null },
        { role: 'main', kinds: ['image'] }
      ]
    });
  });

  it('stops requiring documents in roles that are no longer accepted', async () => {
    await create(`${base}/channels`, { code: 'web', label: 'Web' });
    const path = `${typePath}/${typeId}/asset-requirements`;
    const required = [
      { channel: 'web', role_code: 'certificate', kind: 'document', min_count: 1, blocking: true }
    ];
    const set = await call('PUT', path, { requirements: required });
    expect(set.status, await set.clone().text()).toBe(200);

    const { warnings } = await allow(only('gallery'));
    expect(warnings).toEqual([expect.stringContaining('Certificate')]);
    expect(await (await call('GET', path)).json()).toEqual([]);
    expect((await call('PUT', path, { requirements: required })).status).toBe(400);
  });

  it('follows a role that stops taking a kind or comes to hold one asset', async () => {
    await create(`${base}/channels`, { code: 'web', label: 'Web' });
    const path = `${typePath}/${typeId}/asset-requirements`;
    const required = ['document', 'image'].map(kind => ({
      channel: 'web',
      role_code: 'size_chart',
      kind,
      min_count: 2,
      blocking: true
    }));
    expect((await call('PUT', path, { requirements: required })).status).toBe(200);

    const change = (body: unknown) => call('PATCH', `${base}/asset-roles/size_chart`, body);
    expect((await change({ kinds: ['image'] })).status).toBe(200);
    expect(await (await call('GET', path)).json()).toEqual([required[1]]);
    expect((await change({ single: true })).status).toBe(200);
    expect(await (await call('GET', path)).json()).toEqual([{ ...required[1], min_count: 1 }]);
  });
});

describe('asset link proposals', () => {
  it('approves role, order, channels, localized alt text and inherited visibility together', async () => {
    await create(`${base}/locales`, { code: 'en', label: 'English' });
    const inherited = await linked(model.id, (await assetNamed('inherited.jpg')).id, 'gallery');
    const first = await linked(moss.id, (await assetNamed('first.jpg')).id, 'gallery');
    const second = await linked(moss.id, (await assetNamed('second.jpg')).id, 'detail');
    await create(`${base}/channels`, { code: 'proposal_channel', label: 'Proposal channel' });
    const structural_changes = [
      { kind: 'asset.move', entity_id: moss.id, link_id: second.id, role: 'gallery' },
      { kind: 'asset.order', entity_id: moss.id, role: 'gallery', links: [second.id, first.id] },
      {
        kind: 'asset.channels',
        entity_id: moss.id,
        link_id: first.id,
        channels: ['proposal_channel']
      },
      {
        kind: 'asset.alt',
        entity_id: moss.id,
        link_id: first.id,
        locale: 'en',
        text: 'First image'
      },
      { kind: 'asset.hide', entity_id: moss.id, link_id: inherited.id, hidden: true }
    ];
    const before = await list(moss.id);
    const request = await create(`${base}/change-requests`, {
      entity_id: moss.id,
      title: 'Update assets',
      structural_changes,
      submit: true
    });
    expect(await list(moss.id)).toEqual(before);
    const result = await call('POST', `${base}/change-requests/${request.id}/approve`, {});
    expect(result.status, await result.clone().text()).toBe(200);
    expect(await list(moss.id)).toMatchObject([
      { id: second.id, role: 'gallery', sort_order: 0 },
      {
        id: first.id,
        role: 'gallery',
        sort_order: 1,
        channels: ['proposal_channel'],
        alt: { en: 'First image' }
      },
      { id: inherited.id, hidden_here: true, effective: false }
    ]);
    const restore = await create(`${base}/change-requests`, {
      entity_id: moss.id,
      title: 'Restore inherited link',
      structural_changes: [
        { kind: 'asset.unlink', entity_id: moss.id, link_id: first.id },
        { kind: 'asset.hide', entity_id: moss.id, link_id: inherited.id, hidden: false }
      ],
      submit: true
    });
    expect((await call('POST', `${base}/change-requests/${restore.id}/approve`, {})).status).toBe(
      200
    );
    expect(await list(moss.id)).toMatchObject([
      { id: second.id },
      { id: inherited.id, hidden_here: false, effective: true }
    ]);
  });
});

describe('replacing an asset on one record only', () => {
  const picture = async () =>
    new Uint8Array(
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#357' } })
        .png()
        .toBuffer()
    );
  const pdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');

  const replace = async (
    entityId: string,
    linkId: string,
    body?: Uint8Array<ArrayBuffer>,
    cookie = admin
  ) =>
    app.request(`/api${entityAssets}/${entityId}/assets/${linkId}/file`, {
      method: 'PUT',
      headers: { cookie, 'content-disposition': 'attachment; filename="new.png"' },
      body: body ?? (await picture())
    });

  const replaced = async (entityId: string, linkId: string) => {
    const response = await replace(entityId, linkId);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Json & { link_id: string };
  };

  const setUp = async () => {
    await create(`${base}/locales`, { code: 'en', label: 'English' });
    await create(`${base}/channels`, { code: 'web', label: 'Web' });
  };

  const describeLink = async (entityId: string, linkId: string) => {
    expect(
      (await call('PUT', `${entityAssets}/${entityId}/assets/${linkId}/alt/en`, { text: 'Front' }))
        .status
    ).toBe(200);
    await db.assetDelivery.setLinkChannels('default', linkId, ['web']);
  };

  const versionsOf = async (entityId: string) =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/history`)).json()) as {
        items: { sequence: number }[];
      }
    ).items;

  /** Refused with the status, leaving no file, asset or link change behind. */
  const refuses = async (status: number, attempt: () => Promise<Response>) => {
    const before = await list(moss.id);
    const count = async () =>
      ((await (await call('GET', `${base}/assets`)).json()) as { items: unknown[] }).items.length;
    const assets = await count();
    const writes = vi.spyOn(storage, 'write');
    const response = await attempt();
    expect(response.status, await response.clone().text()).toBe(status);
    for (const [workspaceId, scope, key] of writes.mock.calls) {
      expect(await storage.exists(workspaceId, scope, key)).toBe(false);
    }
    writes.mockRestore();
    expect(await list(moss.id)).toEqual(before);
    expect(await count()).toBe(assets);
  };

  it('follows the asset roles of the entity type', async () => {
    const chart = await assetNamed('chart.jpg');
    const inherited = await linked(model.id, chart.id, 'size_chart');
    const own = await linked(moss.id, chart.id, 'size_chart');
    const allow = async (asset_roles: unknown) =>
      expect((await call('PATCH', `${base}/entity-types/${typeId}`, { asset_roles })).status).toBe(
        200
      );
    await allow([{ role: 'size_chart', kinds: ['image'] }]);
    await refuses(409, () => replace(moss.id, own.id, pdf));
    await refuses(409, () => replace(moss.id, inherited.id, pdf));

    // A link the type no longer accepts can get another image, but no new link is made in its role
    await allow([]);
    await refuses(409, () => replace(black.id, inherited.id));
    await replaced(moss.id, own.id);
  });

  it('points the record’s own link at the new asset, keeping the rest of it', async () => {
    await setUp();
    const front = await assetNamed('front.jpg');
    const own = await linked(moss.id, front.id, 'gallery');
    await linked(moss.id, (await assetNamed('back.jpg')).id, 'gallery');
    await linked(black.id, front.id, 'gallery');
    await describeLink(moss.id, own.id);
    const [before] = await versionsOf(moss.id);
    const versions = (await versionsOf(moss.id)).length;

    const asset = await replaced(moss.id, own.id);

    expect(asset).toMatchObject({ link_id: own.id, name: 'new.png', usage_count: 1 });
    expect((await list(moss.id))[0]).toMatchObject({
      id: own.id,
      asset: { id: asset.id },
      role: 'gallery',
      sort_order: 0,
      channels: ['web'],
      alt: { en: 'Front' }
    });
    expect(await has(moss.id)).toEqual(['gallery:new.png', 'gallery:back.jpg']);
    expect(await has(black.id)).toEqual(['gallery:front.jpg']);

    expect(await versionsOf(moss.id)).toHaveLength(versions + 1);
    const restored = await call(
      'POST',
      `${base}/entities/${moss.id}/history/${before!.sequence}/restore`
    );
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await has(moss.id)).toEqual(['gallery:front.jpg', 'gallery:back.jpg']);
  });

  it('keeps the default alt text that the link falls back to', async () => {
    await setUp();
    const front = await assetNamed('front.jpg');
    const own = await linked(moss.id, front.id, 'gallery');
    const inherited = await linked(model.id, front.id, 'gallery');
    const set = await call('PUT', `${base}/assets/${front.id}/alt/en`, { text: 'A moss jacket' });
    expect(set.status, await set.clone().text()).toBe(200);

    expect(await replaced(moss.id, own.id)).toMatchObject({
      default_alt: { en: 'A moss jacket' }
    });
    expect(await replaced(black.id, inherited.id)).toMatchObject({
      default_alt: { en: 'A moss jacket' }
    });
  });

  it('hides an inherited link and links the new asset on the record', async () => {
    await setUp();
    const main = await linked(model.id, (await assetNamed('main.jpg')).id, 'main');
    await describeLink(model.id, main.id);

    const asset = await replaced(moss.id, main.id);

    expect(asset.link_id).not.toBe(main.id);
    expect(await list(moss.id)).toMatchObject([
      {
        id: asset.link_id,
        asset: { id: asset.id },
        inherited: false,
        role: 'main',
        channels: ['web'],
        alt: { en: 'Front' }
      },
      { id: main.id, hidden_here: true, effective: false }
    ]);
    expect(await has(mossM.id)).toEqual(['main:new.png']);
    expect(await has(model.id)).toEqual(['main:main.jpg']);
    expect(await has(black.id)).toEqual(['main:main.jpg']);
  });

  it('keeps the asset away from a record below that hid the old one', async () => {
    const inherited = await linked(model.id, (await assetNamed('camp.jpg')).id, 'gallery');
    await call('PUT', `${entityAssets}/${mossM.id}/assets/${inherited.id}/hidden`);

    await replaced(moss.id, inherited.id);

    expect(await has(moss.id)).toEqual(['gallery:new.png']);
    expect(await has(mossM.id)).toEqual([]);
  });

  it('refuses a file that does not fit', async () => {
    const own = await linked(moss.id, (await assetNamed('front.jpg')).id, 'gallery');
    await refuses(409, () => replace(moss.id, own.id, pdf));
    await refuses(415, () => replace(moss.id, own.id, new Uint8Array([1, 2, 3])));
  });

  it('refuses a link that the record does not have the asset of', async () => {
    const hidden = await linked(model.id, (await assetNamed('camp.jpg')).id, 'gallery');
    await call('PUT', `${entityAssets}/${moss.id}/assets/${hidden.id}/hidden`);
    const outranked = await linked(model.id, (await assetNamed('main.jpg')).id, 'main');
    await linked(moss.id, (await assetNamed('moss.jpg')).id, 'main');
    const sibling = await linked(black.id, (await assetNamed('black.jpg')).id, 'gallery');

    await refuses(409, () => replace(moss.id, hidden.id));
    await refuses(409, () => replace(moss.id, outranked.id));
    await refuses(404, () => replace(moss.id, sibling.id));
    await refuses(404, () => replace(moss.id, randomUUID()));
    await refuses(404, () => replace(randomUUID(), sibling.id));
  });

  it('refuses an asset that is linked from a DAM', async () => {
    const asset = await assetNamed('dam.jpg');
    const own = await linked(moss.id, asset.id, 'gallery');
    const getAsset = db.assets.getAsset.bind(db.assets);
    const row = (await getAsset('default', asset.id))!;
    const dam = {
      connector: 'dam',
      external_id: '1',
      synced_at: now,
      missing: false,
      error: null
    } as NonNullable<typeof row.dam>;
    const read = vi.spyOn(db.assets, 'getAsset').mockResolvedValue({ ...row, dam });
    const response = await replace(moss.id, own.id);
    read.mockRestore();
    expect(response.status).toBe(409);
    expect((await list(moss.id))[0]!.asset.id).toBe(asset.id);
  });

  it('is for those who may edit the record directly', async () => {
    await create(`${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
    const viewer = await userWith('viewer', [{ role: 'viewer' }]);
    const limited = await userWith('limited', [{ role: 'editor', catalogs: ['sweden'] }]);
    const editor = await userWith('editor', [{ role: 'editor' }]);
    const own = await linked(moss.id, (await assetNamed('front.jpg')).id, 'gallery');

    await refuses(403, () => replace(moss.id, own.id, undefined, viewer));
    await refuses(404, () => replace(moss.id, own.id, undefined, limited));
    const policy = await call('PUT', `${base}/change-policy`, {
      role_ids: ['editor'],
      user_ids: [],
      attribute_group_ids: []
    });
    expect(policy.status, await policy.clone().text()).toBe(200);
    await refuses(403, () => replace(moss.id, own.id, undefined, editor));
  });

  it('counts the records that link an asset once each', async () => {
    const front = await assetNamed('front.jpg');
    await linked(moss.id, front.id, 'gallery');
    await linked(moss.id, front.id, 'detail');
    await linked(black.id, front.id, 'gallery');
    const usage = await call('GET', `${base}/assets/${front.id}/usage`);
    expect(await usage.json()).toMatchObject({ restricted: 0, record_count: 2 });
  });
});

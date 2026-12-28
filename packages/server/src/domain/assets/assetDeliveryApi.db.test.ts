import { randomUUID } from 'node:crypto';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import type { AssetPreview, ChannelAssetConfig } from '@hyllahq/api-types/assetDeliveryContract';
import sharp from 'sharp';
import { createAssetRenderJob } from './assetRenderJob';
import { RENDITION_SCOPE } from './assetRenditionStore';
import { publicImagePath } from './publicImages';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createMemoryStorage } from '../../storage/memoryStorage';
import type { FileStorage } from '../../storage/fileStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { openChangeSet, recordHistory } from '../history/historyService';
import type { AssetDb } from './db/assetsDatabase';
import { everyDefaultAssetRole } from './defaultAssetRoles';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  PUBLIC_APP_URL: 'https://pim.example/'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let admin: string;
let entityId: string;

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

const assetOf = async (kind: AssetDb['kind'], name = `file-${kind}`) => {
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

const linked = async (assetId: string, role = 'gallery') => {
  const response = await call('POST', `${base}/entities/${entityId}/assets`, {
    asset_id: assetId,
    role
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

beforeEach(async () => {
  db = await createTestDatabase();
  storage = createMemoryStorage();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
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
  admin = await login('admin');

  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    asset_roles: everyDefaultAssetRole(),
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
  entityId = randomUUID();
  await db.entities.createEntity({
    id: entityId,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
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
});

afterEach(() => db.core.close());

const png = (background: string) =>
  sharp({ create: { width: 400, height: 300, channels: 3, background } })
    .composite([
      {
        input: { create: { width: 100, height: 100, channels: 3, background: '#203040' } },
        left: 150,
        top: 100
      }
    ])
    .png()
    .toBuffer();

const upload = async (background: string, name: string) => {
  const response = await app.request(`/api${base}/assets`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${name}"`,
      cookie: admin
    },
    body: new Uint8Array(await png(background))
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Asset;
};

const putConfig = (channel: string, config: Partial<ChannelAssetConfig>) =>
  call('PUT', `${base}/channels/${channel}/assets`, {
    renditions: [],
    video: 'file',
    document: 'file',
    rules: [],
    ...config
  });

/** Runs the queued renditions, as the job server does. */
const renderAll = async () => {
  const job = createAssetRenderJob(db, storage);
  for (const assetId of await db.assetDelivery.listImageAssetIds('default')) {
    await job.handler({
      runId: 'run',
      payload: { workspaceId: 'default', assetId },
      attempt: 1,
      signal: new AbortController().signal,
      workspaceId: 'default',
      createdBy: null,
      checkpoint: null,
      commitChunk: async work => {
        await db.core.transaction(async tx => {
          await work(tx);
        });
      }
    });
  }
};

const preview = async (channel = 'web', locale = 'sv-SE') => {
  const response = await call(
    'GET',
    `${base}/entities/${entityId}/assets/preview?channel=${channel}&locale=${locale}`
  );
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as AssetPreview;
};

const completeness = async (id = entityId) =>
  (
    (await (await call('GET', `${base}/entities/${id}/completeness`)).json()) as {
      cells: {
        channel: string;
        locale: string;
        required: number;
        filled: number;
        missing: string[];
      }[];
    }
  ).cells;

const WEB = {
  code: 'web',
  format: 'webp',
  max_width: 200,
  max_height: 200,
  fit: 'inside',
  quality: 80
};

describe('channel asset configuration', () => {
  it('keeps what a channel takes, and starts with files and nothing else', async () => {
    const empty = await call('GET', `${base}/channels/web/assets`);
    expect(await empty.json()).toEqual({
      channel: 'web',
      renditions: [],
      video: 'file',
      document: 'file',
      rules: [],
      public_images: false
    });
    const rules = [{ id: 'r1', type: 'min_count', role: 'main', count: 1 }];
    expect(
      (
        await putConfig('web', {
          renditions: [WEB] as never,
          document: 'link',
          rules: rules as never
        })
      ).status
    ).toBe(200);
    expect(await (await call('GET', `${base}/channels/web/assets`)).json()).toMatchObject({
      renditions: [WEB],
      document: 'link',
      video: 'file',
      rules
    });
  });

  it('refuses a rule on a role that is not there, a count rule without a count and a repeated code', async () => {
    const rule = (overrides: object) => ({
      id: 'r',
      type: 'min_count',
      role: null,
      count: 1,
      ...overrides
    });
    expect((await putConfig('web', { rules: [rule({ role: 'nope' })] as never })).status).toBe(400);
    expect((await putConfig('web', { rules: [rule({ count: null })] as never })).status).toBe(400);
    expect((await putConfig('web', { renditions: [WEB, WEB] as never })).status).toBe(400);
    expect((await putConfig('nope', {})).status).toBe(404);
  });

  it('is for those who may edit the schema', async () => {
    const response = await app.request(`/api${base}/channels/web/assets`, { method: 'PUT' });
    expect(response.status).toBe(401);
  });
});

describe('public image links', () => {
  const rendered = async (public_images: boolean) => {
    await putConfig('web', { renditions: [WEB] as never, public_images });
    const asset = await upload('#ffffff', 'chair.png');
    await renderAll();
    const [rendition] = await db.assetDelivery.listRenditions('default', { assetIds: [asset.id] });
    return { asset, path: publicImagePath('default', rendition!) };
  };

  it('serve a rendition to anyone, only while the channel has them on', async () => {
    const { path } = await rendered(true);
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect((await app.request(path, { method: 'HEAD' })).status).toBe(200);
    const unknown = `/api/public/images/default/${randomUUID()}.webp`;
    expect((await app.request(unknown)).status).toBe(404);

    await putConfig('web', { renditions: [WEB] as never });
    expect((await app.request(path)).status).toBe(404);
  });

  it('keep serving the earlier image once it is rendered again, until the asset goes', async () => {
    const { asset, path } = await rendered(true);
    const smaller = { ...WEB, max_width: 100, max_height: 100 };
    await putConfig('web', { renditions: [smaller] as never, public_images: true });
    await renderAll();
    const [current] = await db.assetDelivery.listRenditions('default', { assetIds: [asset.id] });
    expect(publicImagePath('default', current!)).not.toBe(path);
    expect((await app.request(path)).status).toBe(200);

    const [retired] = await db.assetDelivery.listRetiredRenditions('default', {});
    expect((await call('DELETE', `${base}/assets/${asset.id}`)).status).toBe(200);
    expect((await app.request(path)).status).toBe(404);
    expect(await storage.exists('default', RENDITION_SCOPE, retired!.file_key)).toBe(false);
  });

  it('are off unless turned on', async () => {
    const { path } = await rendered(false);
    expect((await app.request(path)).status).toBe(404);
  });

  it('includes absolute, publicly deliverable image URLs in product structured data', async () => {
    const { asset, path } = await rendered(true);
    await linked(asset.id, 'gallery');
    expect(
      (
        await call('PATCH', `${base}/channels/web`, {
          templates: [{ target_field: 'name', template: 'Chair' }]
        })
      ).status
    ).toBe(200);
    const endpoint = `${base}/channels/web/products/${entityId}/structured-data?locale=en`;
    const response = await call('GET', endpoint);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      '@type': 'Product',
      image: [`https://pim.example${path}`]
    });
    await putConfig('web', { renditions: [WEB] as never, public_images: false });
    expect(await (await call('GET', endpoint)).json()).not.toHaveProperty('image');
  });

  it('stop when the rights to the image end', async () => {
    const { asset, path } = await rendered(true);
    const stored = (await db.assets.getAsset('default', asset.id))!;
    await db.assets.updateAsset({ ...stored, expires_at: '2020-01-01' });
    expect((await app.request(path)).status).toBe(404);
  });
});

describe('renditions', () => {
  it('are made after an upload, replaced and removed with it', async () => {
    await putConfig('web', { renditions: [WEB] as never });
    const asset = await upload('#ffffff', 'chair.png');
    await renderAll();
    const [rendition] = await db.assetDelivery.listRenditions('default', { assetIds: [asset.id] });
    expect(rendition).toMatchObject({
      channel_code: 'web',
      rendition_code: 'web',
      content_type: 'image/webp',
      width: 200,
      height: 150
    });
    expect(await storage.exists('default', RENDITION_SCOPE, rendition!.file_key)).toBe(true);

    // Running again changes nothing
    await renderAll();
    expect((await db.assetDelivery.listRenditions('default', {}))[0]?.file_key).toBe(
      rendition!.file_key
    );

    // Settings that change make a new file, and the old one goes
    await putConfig('web', { renditions: [{ ...WEB, max_width: 100, max_height: 100 }] as never });
    await renderAll();
    const [again] = await db.assetDelivery.listRenditions('default', {});
    expect(again).toMatchObject({ width: 100, height: 75 });
    expect(await storage.exists('default', RENDITION_SCOPE, rendition!.file_key)).toBe(false);

    // A rendition no channel takes any more goes
    await putConfig('web', {});
    await renderAll();
    expect(await db.assetDelivery.listRenditions('default', {})).toEqual([]);
    expect(await storage.exists('default', RENDITION_SCOPE, again!.file_key)).toBe(false);
  });

  it('go with a deleted asset and with a deleted channel', async () => {
    await putConfig('web', { renditions: [WEB] as never });
    const gone = await upload('#ffffff', 'gone.png');
    await renderAll();
    const [first] = await db.assetDelivery.listRenditions('default', {});
    expect((await call('DELETE', `${base}/assets/${gone.id}`)).status).toBe(200);
    expect(await storage.exists('default', RENDITION_SCOPE, first!.file_key)).toBe(false);

    await upload('#ffffff', 'stays.png');
    await renderAll();
    const [second] = await db.assetDelivery.listRenditions('default', {});
    expect((await call('DELETE', `${base}/channels/web`)).status).toBe(200);
    expect(await db.assetDelivery.listRenditions('default', {})).toEqual([]);
    expect(await storage.exists('default', RENDITION_SCOPE, second!.file_key)).toBe(false);
  });
});

describe('limiting a link to channels', () => {
  beforeEach(async () => {
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'amazon',
      label: 'Amazon',
      locale_codes: ['en'],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: now
    });
  });

  it('delivers a link only to the channels it is limited to', async () => {
    const sheet = await linked((await assetOf('document', 'safety.pdf')).id, 'safety_information');
    const everywhere = await linked(
      (await assetOf('document', 'care.pdf')).id,
      'care_instructions'
    );
    const set = (channels: string[]) =>
      call('PUT', `${base}/entities/${entityId}/assets/${sheet}/channels`, { channels });
    expect((await set(['amazon'])).status).toBe(200);

    const reasons = async (channel: string) =>
      (await preview(channel, 'en')).items
        .map(item => [item.asset.name, item.reason])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(await reasons('amazon')).toEqual([
      ['care.pdf', null],
      ['safety.pdf', null]
    ]);
    expect(await reasons('web')).toEqual([
      ['care.pdf', null],
      ['safety.pdf', 'not_in_channel']
    ]);

    const listed = (await (
      await call('GET', `${base}/entities/${entityId}/assets`)
    ).json()) as EntityAsset[];
    expect(listed.find(item => item.id === sheet)?.channels).toEqual(['amazon']);
    expect(listed.find(item => item.id === everywhere)?.channels).toEqual([]);

    // An empty list is every channel again
    expect((await set([])).status).toBe(200);
    expect(await reasons('web')).toEqual([
      ['care.pdf', null],
      ['safety.pdf', null]
    ]);
  });

  it('refuses an unknown channel and a link of another record', async () => {
    const sheet = await linked((await assetOf('document')).id, 'safety_information');
    const put = (id: string, channels: string[]) =>
      call('PUT', `${base}/entities/${id}/assets/${sheet}/channels`, { channels });
    expect((await put(entityId, ['nope'])).status).toBe(400);
    expect((await put(randomUUID(), [])).status).toBe(404);
  });

  const history = () => `${base}/entities/${entityId}/history`;

  const latest = async () =>
    ((await (await call('GET', history())).json()) as { items: { sequence: number }[] }).items[0]!
      .sequence;

  const changesOf = async (sequence: number) =>
    (
      (await (await call('GET', `${history()}/${sequence}`)).json()) as {
        changes: { kind: string; old_value: unknown; new_value: unknown }[];
      }
    ).changes;

  const restore = (sequence: number) => call('POST', `${history()}/${sequence}/restore`);

  const setChannels = async (link: string, channels: string[]) => {
    const response = await call('PUT', `${base}/entities/${entityId}/assets/${link}/channels`, {
      channels
    });
    expect(response.status, await response.clone().text()).toBe(200);
  };

  const channelsOfLinks = async () =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/assets`)).json()) as EntityAsset[]
    ).map(item => [item.id, item.channels]);

  const unlink = (link: string) => call('DELETE', `${base}/entities/${entityId}/assets/${link}`);

  /** A version as written before channels were part of history. */
  const legacyVersion = async (
    link: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ) => {
    const changeSet = await openChangeSet(db, { workspaceId: 'default' });
    await recordHistory(db, changeSet, [
      { entityId, kind: 'asset', targetKey: link, old: before, new: after }
    ]);
  };

  it('writes a version when the channels of a link change', async () => {
    const link = await linked((await assetOf('document')).id, 'safety_information');
    await setChannels(link, ['web', 'amazon']);
    const version = await latest();
    expect(await changesOf(version)).toEqual([
      expect.objectContaining({
        kind: 'asset',
        old_value: expect.objectContaining({ channels: [] }),
        new_value: expect.objectContaining({ channels: ['amazon', 'web'] })
      })
    ]);
    await setChannels(link, ['amazon', 'web']);
    expect(await latest()).toBe(version);
  });

  it('restores the channels of a link, whether it was changed or removed since', async () => {
    const link = await linked((await assetOf('document')).id, 'safety_information');
    await setChannels(link, ['amazon']);
    const limited = await latest();

    await setChannels(link, ['web']);
    expect((await restore(limited)).status).toBe(200);
    expect(await channelsOfLinks()).toEqual([[link, ['amazon']]]);

    await unlink(link);
    expect(await changesOf(await latest())).toEqual([
      expect.objectContaining({ old_value: expect.objectContaining({ channels: ['amazon'] }) })
    ]);
    expect((await restore(limited)).status).toBe(200);
    expect(await channelsOfLinks()).toEqual([[link, ['amazon']]]);
  });

  it('keeps the channels of a link when the old version does not say which they were', async () => {
    const asset = await assetOf('document');
    const link = await linked(asset.id, 'safety_information');
    await setChannels(link, ['amazon']);
    const before = await latest();
    const state = { asset_id: asset.id, asset_name: asset.name, role: 'safety_information' };
    await legacyVersion(link, { ...state, sort_order: 1 }, { ...state, sort_order: 0 });

    expect((await restore(before)).status).toBe(200);
    expect(await channelsOfLinks()).toEqual([[link, ['amazon']]]);
  });

  it('refuses to recreate a link from a version that does not say which channels it had', async () => {
    const asset = await assetOf('document');
    const link = await linked(asset.id, 'safety_information');
    const before = await latest();
    await db.assetLinks.deleteLink('default', link);
    await legacyVersion(
      link,
      { asset_id: asset.id, asset_name: asset.name, role: 'safety_information', sort_order: 0 },
      null
    );

    const response = await restore(before);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { message: string }).message).toContain(
      'channel limits were kept in history'
    );
    expect(await channelsOfLinks()).toEqual([]);
  });

  it('refuses to restore a channel that no longer exists', async () => {
    const link = await linked((await assetOf('document')).id, 'safety_information');
    await setChannels(link, ['amazon', 'web']);
    const both = await latest();
    await setChannels(link, ['web']);
    expect((await call('DELETE', `${base}/channels/amazon`)).status).toBe(200);

    const response = await restore(both);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: "Channel 'amazon' no longer exists" });
  });

  it('keeps a channel that is the only one of a link from being deleted', async () => {
    const link = await linked((await assetOf('document', 'safety.pdf')).id, 'safety_information');
    await setChannels(link, ['amazon']);

    const response = await call('DELETE', `${base}/channels/amazon`);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toContain('safety.pdf');
    expect(await channelsOfLinks()).toEqual([[link, ['amazon']]]);
  });

  it('records the channel a link loses when the channel is deleted', async () => {
    const link = await linked((await assetOf('document')).id, 'safety_information');
    await setChannels(link, ['amazon', 'web']);
    const before = await latest();

    expect((await call('DELETE', `${base}/channels/amazon`)).status).toBe(200);
    expect(await channelsOfLinks()).toEqual([[link, ['web']]]);
    const version = await latest();
    expect(version).toBeGreaterThan(before);
    expect(await changesOf(version)).toEqual([
      expect.objectContaining({
        old_value: expect.objectContaining({ channels: ['amazon', 'web'] }),
        new_value: expect.objectContaining({ channels: ['web'] })
      })
    ]);
  });
});

describe('the preview', () => {
  it('holds an image back until its renditions are made, then delivers them', async () => {
    await putConfig('web', { renditions: [WEB] as never });
    const asset = await upload('#ffffff', 'chair.png');
    await linked(asset.id, 'main');
    expect((await preview()).items[0]).toMatchObject({
      delivered: false,
      reason: 'rendition_pending',
      as: 'renditions'
    });
    await renderAll();
    const [item] = (await preview()).items;
    expect(item).toMatchObject({ delivered: true, reason: null });
    expect(item?.renditions).toMatchObject([
      { code: 'web', format: 'webp', width: 200, height: 150, ready: true }
    ]);
  });

  it('holds an asset back when its rights have expired and delivers it again once extended', async () => {
    const asset = await assetOf('document', 'certificate.pdf');
    await linked(asset.id, 'safety_information');
    const expire = (expires_at: string | null) =>
      call('PATCH', `/workspaces/default/assets/${asset.id}`, { expires_at });

    expect((await preview()).items[0]).toMatchObject({ delivered: true, reason: null });
    expect((await expire('2020-01-01')).status).toBe(200);
    expect((await preview()).items[0]).toMatchObject({
      delivered: false,
      reason: 'rights_expired',
      asset: { expires_at: '2020-01-01', rights_status: 'expired' }
    });
    expect((await expire(null)).status).toBe(200);
    expect((await preview()).items[0]).toMatchObject({ delivered: true, reason: null });
  });

  it('shows alt text with the locale it fell back to, and what is held back', async () => {
    const link = await linked((await assetOf('image', 'a.png')).id, 'gallery');
    await call('PUT', `${base}/entities/${entityId}/assets/${link}/alt/en`, { text: 'A chair' });
    expect((await preview('web', 'sv-SE')).items[0]).toMatchObject({
      alt: 'A chair',
      alt_locale: 'en'
    });
    // A second main image takes the place of the first, which moves to the gallery
    const main = await linked((await assetOf('image', 'm.png')).id, 'main');
    expect((await preview()).items.map(item => item.link_id)).toContain(main);
  });

  it('is held to the locales a user may see, and needs a known channel and locale', async () => {
    const get = (query: string) =>
      call('GET', `${base}/entities/${entityId}/assets/preview?${query}`);
    expect((await get('channel=nope&locale=en')).status).toBe(404);
    expect((await get('channel=web&locale=xx')).status).toBe(404);
  });
});

describe('rules on assets', () => {
  const rule = (overrides: object) => ({
    id: 'rule',
    type: 'no_images',
    role: null,
    count: null,
    ...overrides
  });

  it('are checked in the preview and count towards completeness', async () => {
    await putConfig('web', { rules: [rule({})] as never });
    // Nothing delivered, so the rule is met, and counts as filled
    expect((await preview()).rules).toMatchObject([{ passed: true }]);
    expect(await completeness()).toMatchObject([
      { required: 1, filled: 1 },
      { required: 1, filled: 1 }
    ]);

    const link = await linked((await assetOf('image', 'a.png')).id, 'gallery');
    expect((await preview()).rules).toMatchObject([
      { passed: false, message: '1 image in any role, but none are allowed' }
    ]);
    expect(await completeness()).toMatchObject([
      { channel: 'web', locale: 'en', required: 1, filled: 0, missing: ['asset_rule:rule'] },
      { channel: 'web', locale: 'sv-SE', required: 1, filled: 0, missing: ['asset_rule:rule'] }
    ]);

    // Unlinking meets it again
    expect((await call('DELETE', `${base}/entities/${entityId}/assets/${link}`)).status).toBe(200);
    expect(await completeness()).toMatchObject([
      { required: 1, filled: 1, missing: [] },
      { required: 1, filled: 1, missing: [] }
    ]);
  });

  it('are rescored when a link is limited to another channel', async () => {
    await putConfig('web', { rules: [rule({})] as never });
    const link = await linked((await assetOf('image', 'a.png')).id, 'gallery');
    expect((await completeness())[0]).toMatchObject({ filled: 0 });
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'amazon',
      label: 'Amazon',
      locale_codes: ['en'],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: now
    });
    await call('PUT', `${base}/entities/${entityId}/assets/${link}/channels`, {
      channels: ['amazon']
    });
    expect((await completeness())[0]).toMatchObject({ filled: 1 });
  });

  it('check the background of an image once the job has looked at it', async () => {
    await putConfig('web', { rules: [rule({ type: 'white_background', role: 'main' })] as never });
    await linked((await upload('#cc3333', 'red.png')).id, 'main');
    // Not checked yet
    expect((await preview()).rules[0]).toMatchObject({
      passed: false,
      message: '1 image in role main not checked yet'
    });
    await renderAll();
    expect((await preview()).rules[0]).toMatchObject({
      passed: false,
      message: '1 image in role main without a white background'
    });
    expect((await completeness())[0]).toMatchObject({ filled: 0 });

    // A white one in its place
    await linked((await upload('#ffffff', 'white.png')).id, 'main');
    await renderAll();
    expect((await preview()).rules[0]).toMatchObject({ passed: true });
    expect((await completeness())[0]).toMatchObject({ filled: 1 });
  });

  it('count assets of a role', async () => {
    await putConfig('web', {
      rules: [rule({ id: 'two', type: 'min_count', role: 'gallery', count: 2 })] as never
    });
    await linked((await assetOf('image', 'a.png')).id, 'gallery');
    expect((await preview()).rules[0]).toMatchObject({ passed: false });
    await linked((await assetOf('image', 'b.png')).id, 'gallery');
    expect((await preview()).rules[0]).toMatchObject({ passed: true });
  });
});

describe('stored completeness', () => {
  let childId: string;

  beforeEach(async () => {
    const parent = (await db.entities.getEntity('default', entityId))!;
    childId = randomUUID();
    await db.entities.createEntity({ ...parent, id: childId, parent_id: entityId });
  });

  /** A rule that the record and its variant meet with this many assets in the gallery. */
  const atLeast = (count: number) =>
    putConfig('web', {
      rules: [{ id: 'gallery', type: 'min_count', role: 'gallery', count }] as never
    });

  const expectFilled = async (filled: number, id = entityId) => {
    const cells = await completeness(id);
    expect(cells.map(cell => cell.filled)).toEqual([filled, filled]);
  };

  const latestVersion = async (id: string) => {
    const response = await call('GET', `${base}/entities/${id}/history`);
    return ((await response.json()) as { items: { sequence: number }[] }).items[0]!.sequence;
  };

  const restore = async (id: string, sequence: number) => {
    const response = await call('POST', `${base}/entities/${id}/history/${sequence}/restore`);
    expect(response.status, await response.clone().text()).toBe(200);
  };

  it('follows links that a restore brings back or removes', async () => {
    await atLeast(1);
    const link = await linked((await assetOf('image', 'a.png')).id);
    const withLink = await latestVersion(entityId);
    await call('DELETE', `${base}/entities/${entityId}/assets/${link}`);
    const withoutLink = await latestVersion(entityId);
    await expectFilled(0);
    await expectFilled(0, childId);

    await restore(entityId, withLink);
    await expectFilled(1);
    await expectFilled(1, childId);

    await restore(entityId, withoutLink);
    await expectFilled(0);
    await expectFilled(0, childId);
  });

  it('follows hides that a restore brings back or removes', async () => {
    await atLeast(1);
    const link = await linked((await assetOf('image', 'a.png')).id);
    const hidden = `${base}/entities/${childId}/assets/${link}/hidden`;
    expect((await call('PUT', hidden)).status).toBe(200);
    const whileHidden = await latestVersion(childId);
    expect((await call('DELETE', hidden)).status).toBe(200);
    const whileShown = await latestVersion(childId);
    await expectFilled(1, childId);

    await restore(childId, whileHidden);
    await expectFilled(0, childId);

    await restore(childId, whileShown);
    await expectFilled(1, childId);
  });

  it('follows alt text that a restore brings back', async () => {
    const role = (await db.assetLinks.getRole('default', 'gallery'))!;
    await db.assetLinks.updateRole({ ...role, alt_required: true });
    const link = await linked((await assetOf('image', 'a.png')).id);
    const alt = `${base}/entities/${entityId}/assets/${link}/alt/en`;
    await call('PUT', alt, { text: 'A chair' });
    const withAlt = await latestVersion(entityId);
    await call('PUT', alt, { text: null });
    const filledInEnglish = async (id: string) =>
      (await completeness(id)).find(cell => cell.locale === 'en')?.filled;
    expect(await filledInEnglish(childId)).toBe(0);

    await restore(entityId, withAlt);
    expect(await filledInEnglish(entityId)).toBe(1);
    expect(await filledInEnglish(childId)).toBe(1);
  });

  it('follows a link that a merge drops', async () => {
    await atLeast(2);
    const original = await assetOf('image', 'a.png');
    const copy = await assetOf('image', 'copy.png');
    await linked(original.id);
    await linked(copy.id);
    await expectFilled(1);
    await expectFilled(1, childId);

    const response = await call('POST', `${base}/assets/${copy.id}/merge`, { into: original.id });
    expect(response.status, await response.clone().text()).toBe(200);
    expect((await preview()).rules).toMatchObject([{ passed: false }]);
    await expectFilled(0);
    await expectFilled(0, childId);
  });

  it('follows the expiry of an asset', async () => {
    await atLeast(1);
    const asset = await assetOf('image', 'licensed.jpg');
    await linked(asset.id);
    const expire = async (expires_at: string | null) =>
      expect((await call('PATCH', `${base}/assets/${asset.id}`, { expires_at })).status).toBe(200);
    await expectFilled(1);

    await expire('2020-01-01');
    expect((await preview()).rules).toMatchObject([{ passed: false }]);
    await expectFilled(0);
    await expectFilled(0, childId);

    await expire(null);
    expect((await preview()).rules).toMatchObject([{ passed: true }]);
    await expectFilled(1);
    await expectFilled(1, childId);
  });
});

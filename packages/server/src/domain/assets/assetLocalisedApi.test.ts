import { randomUUID } from 'node:crypto';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createMemoryStorage } from '../../storage/memoryStorage';
import type { FileStorage } from '../../storage/fileStorage';
import { bytesOf } from '../../storage/fileStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { LOCALE_FILE_SCOPE } from './assetLocaleFiles';
import type { AssetDb } from './db/assetsDatabase';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let admin: string;
let swedishEditor: string;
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

const sendFile = (method: string, path: string, content: string, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/octet-stream', cookie },
    body: new TextEncoder().encode(content)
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

const setAlt = (linkId: string, locale: string, text: string | null, cookie = admin) =>
  call('PUT', `${base}/entities/${entityId}/assets/${linkId}/alt/${locale}`, { text }, cookie);

const altOf = async () => {
  const response = await call('GET', `${base}/entities/${entityId}/assets`);
  return ((await response.json()) as EntityAsset[]).map(item => item.alt);
};

const VTT = 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n';
const PDF = '%PDF-1.4\n%care instructions\n';

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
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
    created_at: now
  });

  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'swedish',
    email: null,
    display_name: 'swedish',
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
    [
      {
        role_id: 'editor',
        catalogs: [],
        locales: ['sv-SE'],
        attribute_groups: []
      }
    ],
    now
  );
  swedishEditor = await login('swedish');
});

afterEach(() => db.core.close());

describe('alt text', () => {
  it('is set per locale on an image link, changed and cleared', async () => {
    const link = await linked((await assetOf('image')).id);
    expect((await setAlt(link, 'en', 'A green jacket')).status).toBe(200);
    expect((await setAlt(link, 'sv-SE', '  En grön jacka  ')).status).toBe(200);
    expect(await altOf()).toEqual([{ en: 'A green jacket', 'sv-SE': 'En grön jacka' }]);

    expect((await setAlt(link, 'en', 'A moss jacket')).status).toBe(200);
    expect((await setAlt(link, 'sv-SE', null)).status).toBe(200);
    expect((await setAlt(link, 'sv-SE', '')).status).toBe(200);
    expect(await altOf()).toEqual([{ en: 'A moss jacket' }]);
  });

  it('refuses a link that is not an image, not the record’s own, or an unknown locale', async () => {
    const document = await linked((await assetOf('document')).id, 'care_instructions');
    expect((await setAlt(document, 'en', 'x')).status).toBe(400);

    const image = await linked((await assetOf('image')).id);
    expect((await setAlt(image, 'de', 'x')).status).toBe(404);
    expect((await setAlt(randomUUID(), 'en', 'x')).status).toBe(404);
  });

  it('is held to the locales a grant is limited to', async () => {
    const link = await linked((await assetOf('image')).id);
    expect((await setAlt(link, 'sv-SE', 'En jacka', swedishEditor)).status).toBe(200);
    expect((await setAlt(link, 'en', 'A jacket', swedishEditor)).status).toBe(403);
  });

  const versions = async () =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/history`)).json()) as {
        items: { sequence: number }[];
      }
    ).items;

  const altChanges = async () => {
    const found: { old_value: unknown; new_value: unknown }[] = [];
    for (const { sequence } of (await versions()).toReversed()) {
      const { changes } = (await (
        await call('GET', `${base}/entities/${entityId}/history/${sequence}`)
      ).json()) as {
        changes: { kind: string; old_value: unknown; new_value: unknown }[];
      };
      found.push(...changes.filter(change => change.kind === 'asset_alt'));
    }
    return found.map(change => [change.old_value, change.new_value]);
  };

  it('is recorded in the history of the record, and goes with an unlinked link', async () => {
    const link = await linked((await assetOf('image', 'front.jpg')).id);
    await setAlt(link, 'en', 'A jacket');
    await setAlt(link, 'en', 'A jacket'); // the same text is not a change
    await setAlt(link, 'en', 'A green jacket');
    await call('DELETE', `${base}/entities/${entityId}/assets/${link}`);

    const state = (text: string) => ({
      asset_name: 'front.jpg',
      locale: 'en',
      text
    });
    expect(await altChanges()).toEqual([
      [null, state('A jacket')],
      [state('A jacket'), state('A green jacket')],
      [state('A green jacket'), null]
    ]);
  });

  it('is restored with an earlier version of the record', async () => {
    const link = await linked((await assetOf('image')).id);
    await setAlt(link, 'en', 'A jacket');
    const [earlier] = await versions();
    await setAlt(link, 'en', 'A green jacket');
    await setAlt(link, 'sv-SE', 'En jacka');

    const restored = await call(
      'POST',
      `${base}/entities/${entityId}/history/${earlier!.sequence}/restore`
    );
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await altOf()).toEqual([{ en: 'A jacket' }]);
  });

  it('filters the library to images with a link that lacks alt text in a locale', async () => {
    const described = await assetOf('image', 'described.jpg');
    const bare = await assetOf('image', 'bare.jpg');
    const describedLink = await linked(described.id);
    await linked(bare.id, 'detail');
    await setAlt(describedLink, 'sv-SE', 'Beskrivning');

    const names = async (locale: string) =>
      (
        (await (await call('GET', `${base}/assets?missing_alt_locale=${locale}`)).json()) as {
          items: Asset[];
        }
      ).items
        .map(asset => asset.name)
        .sort();
    expect(await names('sv-SE')).toEqual(['bare.jpg']);
    expect(await names('en')).toEqual(['bare.jpg', 'described.jpg']);
  });
});

describe('captions and language versions', () => {
  const url = (assetId: string, purpose: string, locale: string) =>
    `${base}/assets/${assetId}/locale-files/${purpose}/${locale}`;

  it('stores a caption of a video per locale, lists it on the asset and serves it', async () => {
    const video = await assetOf('video');
    const put = await sendFile('PUT', url(video.id, 'caption', 'sv-SE'), VTT);
    expect(put.status, await put.clone().text()).toBe(200);
    expect(await put.json()).toMatchObject({
      purpose: 'caption',
      locale: 'sv-SE',
      size: VTT.length
    });

    const asset = (await (await call('GET', `${base}/assets/${video.id}`)).json()) as Asset;
    expect(asset.locale_files.map(f => `${f.purpose}:${f.locale}`)).toEqual(['caption:sv-SE']);

    const download = await call('GET', url(video.id, 'caption', 'sv-SE'));
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('text/vtt');
    expect(await download.text()).toBe(VTT);

    // A new upload replaces the old one, and its file leaves storage
    const { file_key } = (await db.assets.listLocaleFiles('default', [video.id]))[0]!;
    await sendFile(
      'PUT',
      url(video.id, 'caption', 'sv-SE'),
      `${VTT}\n00:03.000 --> 00:04.000\nBye\n`
    );
    expect(await storage.exists('default', LOCALE_FILE_SCOPE, file_key)).toBe(false);
    expect((await db.assets.listLocaleFiles('default', [video.id])).length).toBe(1);
  });

  it('stores the language versions of a document as PDF', async () => {
    const document = await assetOf('document');
    for (const locale of ['en', 'sv-SE']) {
      expect((await sendFile('PUT', url(document.id, 'version', locale), PDF)).status).toBe(200);
    }
    const asset = (await (await call('GET', `${base}/assets/${document.id}`)).json()) as Asset;
    expect(asset.locale_files.map(f => f.locale)).toEqual(['en', 'sv-SE']);
    const download = await call('GET', url(document.id, 'version', 'en'));
    expect(download.headers.get('content-type')).toBe('application/pdf');
    expect(new TextDecoder().decode(await bytesOf(download.body!))).toBe(PDF);
  });

  it('refuses what is not a caption, a PDF, the right kind of asset or a known locale', async () => {
    const video = await assetOf('video');
    const document = await assetOf('document');
    const image = await assetOf('image');
    expect((await sendFile('PUT', url(video.id, 'caption', 'en'), 'Hello')).status).toBe(415);
    expect((await sendFile('PUT', url(video.id, 'caption', 'en'), '')).status).toBe(400);
    expect((await sendFile('PUT', url(document.id, 'version', 'en'), 'plain text')).status).toBe(
      415
    );
    expect((await sendFile('PUT', url(document.id, 'caption', 'en'), VTT)).status).toBe(400);
    expect((await sendFile('PUT', url(image.id, 'version', 'en'), PDF)).status).toBe(400);
    expect((await sendFile('PUT', url(video.id, 'caption', 'de'), VTT)).status).toBe(404);
    expect((await sendFile('PUT', url(randomUUID(), 'caption', 'en'), VTT)).status).toBe(404);
    expect((await sendFile('PUT', url(video.id, 'poster', 'en'), VTT)).status).toBe(404);
    expect(await db.assets.listLocaleFiles('default', [video.id, document.id])).toEqual([]);
  });

  it('is held to the locales a grant is limited to, and to who may edit', async () => {
    const video = await assetOf('video');
    expect(
      (await sendFile('PUT', url(video.id, 'caption', 'sv-SE'), VTT, swedishEditor)).status
    ).toBe(200);
    expect((await sendFile('PUT', url(video.id, 'caption', 'en'), VTT, swedishEditor)).status).toBe(
      403
    );
    expect(
      (await call('DELETE', url(video.id, 'caption', 'en'), undefined, swedishEditor)).status
    ).toBe(403);
  });

  it('deletes a file, and removes the files with the asset', async () => {
    const video = await assetOf('video');
    await sendFile('PUT', url(video.id, 'caption', 'en'), VTT);
    await sendFile('PUT', url(video.id, 'caption', 'sv-SE'), VTT);
    const [first, second] = await db.assets.listLocaleFiles('default', [video.id]);

    expect((await call('DELETE', url(video.id, 'caption', 'en'))).status).toBe(200);
    expect((await call('DELETE', url(video.id, 'caption', 'en'))).status).toBe(404);
    expect(await storage.exists('default', LOCALE_FILE_SCOPE, first!.file_key)).toBe(false);

    expect((await call('DELETE', `${base}/assets/${video.id}`)).status).toBe(200);
    expect(await storage.exists('default', LOCALE_FILE_SCOPE, second!.file_key)).toBe(false);
  });
});

describe('completeness', () => {
  const cells = async () =>
    (
      (await (await call('GET', `${base}/entities/${entityId}/completeness`)).json()) as {
        cells: {
          locale: string;
          required: number;
          filled: number;
          missing: string[];
        }[];
      }
    ).cells;

  it('counts missing alt text of the roles that require it', async () => {
    const link = await linked((await assetOf('image')).id);
    // Nothing requires alt text yet
    expect(await cells()).toEqual([]);

    expect(
      (
        await call('PATCH', `${base}/asset-roles/gallery`, {
          alt_required: true
        })
      ).status
    ).toBe(200);
    expect(await cells()).toMatchObject([
      { locale: 'en', required: 1, filled: 0, missing: [`asset_alt:${link}`] },
      {
        locale: 'sv-SE',
        required: 1,
        filled: 0,
        missing: [`asset_alt:${link}`]
      }
    ]);

    await setAlt(link, 'sv-SE', 'En jacka');
    expect(await cells()).toMatchObject([
      { locale: 'en', filled: 0 },
      { locale: 'sv-SE', filled: 1, missing: [] }
    ]);

    // The fallback chain does not make alt text complete
    await setAlt(link, 'sv-SE', null);
    await setAlt(link, 'en', 'A jacket');
    expect(await cells()).toMatchObject([
      { locale: 'en', filled: 1 },
      { locale: 'sv-SE', filled: 0 }
    ]);

    // Nor does it count for a role that does not require it, or after the role stops doing so
    await linked((await assetOf('image')).id, 'detail');
    expect((await cells())[0]).toMatchObject({ required: 1 });
    await call('PATCH', `${base}/asset-roles/gallery`, { alt_required: false });
    expect(await cells()).toEqual([]);
  });

  it('rescoring follows the links: unlinking removes the requirement', async () => {
    await call('PATCH', `${base}/asset-roles/gallery`, { alt_required: true });
    const link = await linked((await assetOf('image')).id);
    expect(await cells()).toHaveLength(2);
    await call('DELETE', `${base}/entities/${entityId}/assets/${link}`);
    expect(await cells()).toEqual([]);
  });
});

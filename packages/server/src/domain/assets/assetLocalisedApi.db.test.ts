import { randomUUID } from 'node:crypto';
import type { AssetPreview } from '@hyllahq/api-types/assetDeliveryContract';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import type { EventPage } from '@hyllahq/api-types/eventsContract';
import type { HistoryChange, HistoryVersion } from '@hyllahq/api-types/historyContract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createMemoryStorage } from '../../storage/memoryStorage';
import type { FileStorage } from '../../storage/fileStorage';
import { bytesOf } from '../../storage/fileStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { LOCALE_FILE_SCOPE } from './assetLocaleFiles';
import type { AssetDb } from './db/assetsDatabase';
import { everyDefaultAssetRole } from './defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let admin: string;
let swedishEditor: string;
let swedishUserId: string;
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

const unlink = (linkId: string) => call('DELETE', `${base}/entities/${entityId}/assets/${linkId}`);

const setAlt = (linkId: string, locale: string, text: string | null, cookie = admin) =>
  call('PUT', `${base}/entities/${entityId}/assets/${linkId}/alt/${locale}`, { text }, cookie);

const altOf = async () => {
  const response = await call('GET', `${base}/entities/${entityId}/assets`);
  return ((await response.json()) as EntityAsset[]).map(item => item.alt);
};

const VTT = 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n';
const PDF = '%PDF-1.4\n%care instructions\n';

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
  swedishUserId = user.id;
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
  it('refuses to delete a locale used only by alt text', async () => {
    expect((await call('POST', `${base}/locales`, { code: 'fr', label: 'French' })).status).toBe(
      201
    );
    const link = await linked((await assetOf('image')).id);
    expect((await setAlt(link, 'fr', 'Une veste')).status).toBe(200);
    expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(409);
    expect(await altOf()).toEqual([{ fr: 'Une veste' }]);
    expect(await db.locales.getLocale('default', 'fr')).not.toBeNull();

    expect((await setAlt(link, 'fr', null)).status).toBe(200);
    expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(200);
  });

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

  it('applies the record’s locale grants to inherited assets and preview fallbacks', async () => {
    for (const code of ['nordic', 'export']) {
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code,
        label: code,
        created_at: now
      });
    }
    await db.catalogs.addToCatalog('default', entityId, 'nordic', now);
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'fr',
      label: 'French',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    await db.locales.updateLocale('default', 'en', {
      label: 'English',
      fallback_code: 'fr',
      enabled: true
    });
    await db.workspaces.setMemberGrants(
      'default',
      swedishUserId,
      [
        { role_id: 'editor', catalogs: ['nordic'], locales: ['sv-SE', 'fr'], attribute_groups: [] },
        { role_id: 'viewer', catalogs: ['export'], locales: ['en'], attribute_groups: [] }
      ],
      now
    );
    const root = (await db.entities.getEntity('default', entityId))!;
    const child = randomUUID();
    await db.entities.createEntity({ ...root, id: child, parent_id: entityId });
    const other = randomUUID();
    await db.entities.createEntity({ ...root, id: other });
    await db.catalogs.addToCatalog('default', other, 'export', now);

    const image = await assetOf('image');
    const link = await linked(image.id);
    const bare = await assetOf('image', 'Bare');
    for (const [id, assetId] of [
      [child, bare.id],
      [other, image.id]
    ] as const) {
      const response = await call('POST', `${base}/entities/${id}/assets`, {
        asset_id: assetId,
        role: 'gallery'
      });
      expect(response.status).toBe(201);
    }
    expect((await setAlt(link, 'en', 'A jacket')).status).toBe(200);
    expect((await setAlt(link, 'fr', 'Une veste')).status).toBe(200);

    const get = (path: string) => call('GET', `${base}${path}`, undefined, swedishEditor);
    for (const id of [entityId, child]) {
      const response = await get(`/entities/${id}/assets`);
      expect(response.status, await response.clone().text()).toBe(200);
      const items = (await response.json()) as EntityAsset[];
      const item = items.find(item => item.id === link);
      expect(item?.inherited).toBe(id === child);
      expect(item?.alt).toEqual({ fr: 'Une veste' });
    }
    const preview = (locale: string) =>
      get(`/entities/${child}/assets/preview?channel=web&locale=${locale}`);
    expect((await preview('en')).status).toBe(403);
    const swedish = await preview('sv-SE');
    expect(swedish.status).toBe(200);
    expect(
      ((await swedish.json()) as AssetPreview).items.find(item => item.link_id === link)
    ).toMatchObject({ alt: 'Une veste', alt_locale: 'fr' });
    expect((await setAlt(link, 'fr', null)).status).toBe(200);
    const noFallback = (await (await preview('sv-SE')).json()) as AssetPreview;
    expect(noFallback.items.find(item => item.link_id === link)).toMatchObject({
      alt: null,
      alt_locale: null
    });

    const english = await get('/assets?missing_alt_locale=en');
    expect(english.status).toBe(200);
    expect(await english.json()).toMatchObject({ total: 1, items: [{ id: image.id }] });
    const unavailable = await get('/assets?missing_alt_locale=de');
    expect(await unavailable.json()).toMatchObject({ total: 0, items: [] });
  });

  const historyPath = () => `${base}/entities/${entityId}/history`;

  const versions = async () =>
    (
      (await (await call('GET', historyPath())).json()) as {
        items: { sequence: number; message: string | null }[];
      }
    ).items;

  const changesOf = async (sequence: number) => {
    const response = await call('GET', `${historyPath()}/${sequence}`);
    expect(response.status).toBe(200);
    const { changes } = (await response.json()) as {
      changes: { kind: string; target_key: string; old_value: unknown; new_value: unknown }[];
    };
    return changes;
  };

  const restore = (sequence: number) => call('POST', `${historyPath()}/${sequence}/restore`);

  const altChanges = async () => {
    const found: { old_value: unknown; new_value: unknown }[] = [];
    for (const { sequence } of (await versions()).toReversed()) {
      const changes = await changesOf(sequence);
      found.push(...changes.filter(change => change.kind === 'asset_alt'));
    }
    return found.map(change => [change.old_value, change.new_value]);
  };

  it('hides restricted alt-text versions and feed changes while keeping mixed changes', async () => {
    const link = await linked((await assetOf('image')).id);
    const [before] = await versions();
    expect((await setAlt(link, 'en', 'A jacket')).status).toBe(200);
    const [restricted] = await versions();
    expect((await setAlt(link, 'sv-SE', 'En jacka')).status).toBe(200);
    const [allowed] = await versions();
    expect((await unlink(link)).status).toBe(200);
    const [mixed] = await versions();
    const get = (path: string) => call('GET', path, undefined, swedishEditor);

    const list = await get(`${historyPath()}?limit=1&offset=1`);
    expect(await list.json()).toMatchObject({
      total: 3,
      items: [{ sequence: allowed!.sequence, change_count: 1 }]
    });
    expect((await get(`${historyPath()}/${restricted!.sequence}`)).status).toBe(404);
    const detail = await get(`${historyPath()}/${mixed!.sequence}`);
    const { version, changes } = (await detail.json()) as {
      version: HistoryVersion;
      changes: HistoryChange[];
    };
    expect(version.change_count).toBe(2);
    expect(changes).toMatchObject([
      {
        kind: 'asset_alt',
        target_key: `${link}|sv-SE`,
        old_value: { text: 'En jacka' },
        new_value: null
      },
      { kind: 'asset', target_key: link, new_value: null }
    ]);
    const summaries = (await (await get(historyPath())).json()) as {
      items: { sequence: number; summary: { target_key: string }[] }[];
    };
    expect(
      summaries.items
        .find(item => item.sequence === mixed!.sequence)!
        .summary.map(item => item.target_key)
    ).toEqual([`${link}|sv-SE`, link]);
    const state = await get(`${historyPath()}/${allowed!.sequence}/state`);
    const { items: held } = (await state.json()) as {
      items: { kind: string; target_key: string }[];
    };
    expect(held.filter(item => item.kind === 'asset_alt').map(item => item.target_key)).toEqual([
      `${link}|sv-SE`
    ]);
    const compare = await get(
      `${historyPath()}-compare?from=${before!.sequence}&to=${allowed!.sequence}`
    );
    expect(await compare.json()).toMatchObject({
      changes: [{ kind: 'asset_alt', target_key: `${link}|sv-SE`, new_value: { text: 'En jacka' } }]
    });

    const feed = await get(`${base}/events?after=${before!.sequence}&limit=1`);
    expect(await feed.json()).toMatchObject({ events: [], position: restricted!.sequence });
    const issued = await call('POST', '/auth/tokens', {
      name: 'Swedish feed',
      workspace: 'default',
      capabilities: ['workspace.view', 'data.view'],
      locales: ['sv-SE']
    });
    expect(issued.status, await issued.clone().text()).toBe(201);
    const { token } = (await issued.json()) as { token: string };
    const next = await app.request(`/api${base}/events?after=${restricted!.sequence}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(next.status).toBe(200);
    const page = (await next.json()) as EventPage;
    expect(
      page.events.map(event => [event.sequence, event.changes.map(change => change.target_key)])
    ).toEqual([
      [allowed!.sequence, [`${link}|sv-SE`]],
      [mixed!.sequence, [`${link}|sv-SE`, link]]
    ]);
    expect(page.position).toBe(mixed!.sequence);
  });

  it('is recorded in the history of the record, and goes with an unlinked link', async () => {
    const link = await linked((await assetOf('image', 'front.jpg')).id);
    await setAlt(link, 'en', 'A jacket');
    await setAlt(link, 'en', 'A jacket'); // the same text is not a change
    await setAlt(link, 'en', 'A green jacket');
    await unlink(link);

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

    const restored = await restore(earlier!.sequence);
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await altOf()).toEqual([{ en: 'A jacket' }]);
  });

  it('recreates an unlinked image with its historical alt text in one version', async () => {
    const image = await assetOf('image');
    const link = await linked(image.id);
    expect((await setAlt(link, 'en', 'A jacket')).status).toBe(200);
    expect((await setAlt(link, 'sv-SE', 'En jacka')).status).toBe(200);
    const [target] = await versions();
    expect((await setAlt(link, 'en', 'A green jacket')).status).toBe(200);
    expect((await unlink(link)).status).toBe(200);
    const replacement = await linked(image.id);
    const previousVersions = await versions();

    const restored = await restore(target!.sequence);
    expect(restored.status, await restored.clone().text()).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };
    expect(await db.assetLinks.getLink('default', link)).toMatchObject({ asset_id: image.id });
    expect(await db.assetLinks.getLink('default', replacement)).toBeNull();
    expect(await altOf()).toEqual([{ en: 'A jacket', 'sv-SE': 'En jacka' }]);
    expect(await versions()).toEqual([
      expect.objectContaining({ sequence, message: `Restored version ${target!.sequence}` }),
      ...previousVersions
    ]);
    expect(await changesOf(sequence)).toMatchObject([
      { kind: 'asset', target_key: replacement, new_value: null },
      { kind: 'asset', target_key: link, old_value: null, new_value: { asset_id: image.id } },
      { kind: 'asset_alt', target_key: `${link}|en`, new_value: { text: 'A jacket' } },
      { kind: 'asset_alt', target_key: `${link}|sv-SE`, new_value: { text: 'En jacka' } }
    ]);
  });

  it('removes a later link and records its alt-text removals so they can be restored', async () => {
    const archived = await call('PATCH', `${base}/entities/${entityId}`, { status: 'archived' });
    expect(archived.status).toBe(200);
    const [beforeLink] = await versions();
    const image = await assetOf('image', 'front.jpg');
    const link = await linked(image.id);
    expect((await setAlt(link, 'en', 'A jacket')).status).toBe(200);
    const previousVersions = await versions();

    const restored = await restore(beforeLink!.sequence);
    expect(restored.status, await restored.clone().text()).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };
    expect(await altOf()).toEqual([]);
    expect(await db.assetLinks.listAlt('default', [link])).toEqual([]);
    expect(await versions()).toEqual([
      expect.objectContaining({ sequence, message: `Restored version ${beforeLink!.sequence}` }),
      ...previousVersions
    ]);
    expect(await changesOf(sequence)).toEqual([
      {
        kind: 'asset_alt',
        target_key: `${link}|en`,
        old_value: { asset_name: 'front.jpg', locale: 'en', text: 'A jacket' },
        new_value: null
      },
      expect.objectContaining({ kind: 'asset', target_key: link, new_value: null })
    ]);

    const linkedAgain = await restore(previousVersions[0]!.sequence);
    expect(linkedAgain.status, await linkedAgain.clone().text()).toBe(200);
    expect(await db.assetLinks.getLink('default', link)).toMatchObject({ asset_id: image.id });
    expect(await altOf()).toEqual([{ en: 'A jacket' }]);
  });

  it('rolls back the recreated link and history if a historical locale is gone', async () => {
    const locale = await call('POST', `${base}/locales`, { code: 'fr', label: 'French' });
    expect(locale.status, await locale.clone().text()).toBe(201);
    const link = await linked((await assetOf('image')).id);
    expect((await setAlt(link, 'en', 'A jacket')).status).toBe(200);
    expect((await setAlt(link, 'fr', 'Une veste')).status).toBe(200);
    const [target] = await versions();
    expect((await unlink(link)).status).toBe(200);
    expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(200);
    const previousVersions = await versions();

    const restored = await restore(target!.sequence);
    expect(restored.status).toBe(400);
    expect(await restored.json()).toMatchObject({ message: "Locale 'fr' no longer exists" });
    expect(await db.assetLinks.getLink('default', link)).toBeNull();
    expect(await db.assetLinks.listAlt('default', [link])).toEqual([]);
    expect(await versions()).toEqual(previousVersions);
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

  it.each([
    { kind: 'video', purpose: 'caption', bytes: VTT },
    { kind: 'document', purpose: 'version', bytes: PDF }
  ] as const)(
    'refuses to delete a locale used only by a $purpose',
    async ({ kind, purpose, bytes }) => {
      expect((await call('POST', `${base}/locales`, { code: 'fr', label: 'French' })).status).toBe(
        201
      );
      const asset = await assetOf(kind);
      const path = url(asset.id, purpose, 'fr');
      expect((await sendFile('PUT', path, bytes)).status).toBe(200);
      const files = await db.assets.listLocaleFiles('default', [asset.id]);
      expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(409);
      expect(await db.locales.getLocale('default', 'fr')).not.toBeNull();
      expect(await db.assets.listLocaleFiles('default', [asset.id])).toEqual(files);
      const download = await call('GET', path);
      expect(download.status).toBe(200);
      expect(await download.text()).toBe(bytes);

      expect((await call('DELETE', path)).status).toBe(200);
      expect(await storage.exists('default', LOCALE_FILE_SCOPE, files[0]!.file_key)).toBe(false);
      expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(200);
    }
  );

  it('reports a conflict when an upload commits after the locale usage check', async () => {
    expect((await call('POST', `${base}/locales`, { code: 'fr', label: 'French' })).status).toBe(
      201
    );
    const document = await assetOf('document');
    const path = url(document.id, 'version', 'fr');
    expect((await sendFile('PUT', path, PDF)).status).toBe(200);
    // The check runs in the deleting transaction, which SQLite does not interleave with an upload.
    // On PostgreSQL an upload can commit after it, so the check misses the file.
    // Transactions there have their own repository, hence the spy on the class.
    const repository: DatabaseAdapter['locales'] = Object.getPrototypeOf(db.locales);
    const spy = vi.spyOn(repository, 'isLocaleInUse').mockResolvedValueOnce(false);
    try {
      expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(409);
      expect(spy).toHaveBeenCalledWith('default', 'fr');
      expect(await db.locales.getLocale('default', 'fr')).not.toBeNull();
      const download = await call('GET', path);
      expect(download.status).toBe(200);
      expect(await download.text()).toBe(PDF);
    } finally {
      spy.mockRestore();
    }
  });

  it('cleans up an upload when the locale is deleted before its metadata is stored', async () => {
    expect((await call('POST', `${base}/locales`, { code: 'fr', label: 'French' })).status).toBe(
      201
    );
    const document = await assetOf('document');
    const path = url(document.id, 'version', 'fr');
    const write = storage.write.bind(storage);
    const spy = vi.spyOn(storage, 'write').mockImplementationOnce(async (...args) => {
      const stored = await write(...args);
      expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(200);
      return stored;
    });
    try {
      expect((await sendFile('PUT', path, PDF)).ok).toBe(false);
      expect(spy).toHaveBeenCalledTimes(1);
      const [workspace, scope, key] = spy.mock.calls[0]!;
      expect(scope).toBe(LOCALE_FILE_SCOPE);
      expect(await storage.exists(workspace, scope, key)).toBe(false);
      expect(await db.assets.listLocaleFiles('default', [document.id])).toEqual([]);
      expect(await db.locales.getLocale('default', 'fr')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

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

  it.each([
    { kind: 'video', purpose: 'caption', bytes: VTT, extension: 'vtt' },
    { kind: 'document', purpose: 'version', bytes: PDF, extension: 'pdf' }
  ] as const)(
    'keeps the file name of a $purpose, and downloads it by that name',
    async ({ kind, purpose, bytes, extension }) => {
      const asset = await assetOf(kind, 'manual');
      const path = url(asset.id, purpose, 'sv-SE');
      const put = async (name?: string) => {
        const response = await app.request(`/api${path}`, {
          method: 'PUT',
          headers: {
            cookie: admin,
            ...(name === undefined
              ? {}
              : {
                  'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`
                })
          },
          body: new TextEncoder().encode(bytes)
        });
        expect(response.status, await response.clone().text()).toBe(200);
        return ((await response.json()) as { name: string }).name;
      };
      const listed = async () =>
        (
          (await (await call('GET', `${base}/assets/${asset.id}`)).json()) as Asset
        ).locale_files.map(file => file.name);

      expect(await put(`../mapp/skötsel\n.${extension}`)).toBe(`skötsel.${extension}`);
      expect(await listed()).toEqual([`skötsel.${extension}`]);
      expect((await call('GET', path)).headers.get('content-disposition')).toContain(
        `filename*=UTF-8''sk%C3%B6tsel.${extension}`
      );

      expect(await put(`v2.${extension}`)).toBe(`v2.${extension}`);
      expect(await listed()).toEqual([`v2.${extension}`]);

      expect(await put()).toBe(`manual.sv-SE.${extension}`);
    }
  );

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

describe('default alt text', () => {
  const setDefault = (assetId: string, locale: string, text: string | null, cookie = admin) =>
    call('PUT', `${base}/assets/${assetId}/alt/${locale}`, { text }, cookie);

  const missingOf = async (id: string) =>
    (
      (await (await call('GET', `${base}/entities/${id}/completeness`)).json()) as {
        cells: { locale: string; filled: number }[];
      }
    ).cells
      .filter(cell => cell.filled === 0)
      .map(cell => cell.locale);

  const addEntity = async (parent: string | null) => {
    const id = randomUUID();
    const root = (await db.entities.getEntity('default', entityId))!;
    await db.entities.createEntity({ ...root, id, parent_id: parent });
    return id;
  };

  it('is set, trimmed and cleared, and returned with the asset and its links', async () => {
    const image = await assetOf('image');
    const link = await linked(image.id);
    const response = await setDefault(image.id, 'en', '  A jacket ');
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ id: image.id, default_alt: { en: 'A jacket' } });

    // The link still has no text of its own
    const items = (await (
      await call('GET', `${base}/entities/${entityId}/assets`)
    ).json()) as EntityAsset[];
    expect(items).toMatchObject([
      { id: link, alt: {}, asset: { default_alt: { en: 'A jacket' } } }
    ]);

    expect(await (await setDefault(image.id, 'en', ' ')).json()).toMatchObject({ default_alt: {} });
  });

  it('refuses other kinds, unknown assets and unknown locales', async () => {
    const image = await assetOf('image');
    expect((await setDefault((await assetOf('document')).id, 'en', 'x')).status).toBe(400);
    expect((await setDefault(randomUUID(), 'en', 'x')).status).toBe(404);
    expect((await setDefault(image.id, 'de', 'x')).status).toBe(404);
  });

  it('is edited and read only at the locales of a grant', async () => {
    const image = await assetOf('image');
    await linked(image.id);
    expect((await setDefault(image.id, 'en', 'A jacket')).status).toBe(200);
    expect((await setDefault(image.id, 'en', 'x', swedishEditor)).status).toBe(403);
    const own = await setDefault(image.id, 'sv-SE', 'En jacka', swedishEditor);
    expect(own.status).toBe(200);
    const swedish = { 'sv-SE': 'En jacka' };
    expect(((await own.json()) as Asset).default_alt).toEqual(swedish);

    const get = async (path: string) =>
      (await call('GET', `${base}${path}`, undefined, swedishEditor)).json();
    expect(((await get(`/assets/${image.id}`)) as Asset).default_alt).toEqual(swedish);
    expect(((await get('/assets')) as { items: Asset[] }).items[0]!.default_alt).toEqual(swedish);
    expect(
      ((await get(`/entities/${entityId}/assets`)) as EntityAsset[])[0]!.asset.default_alt
    ).toEqual(swedish);

    // A preview does not fall back to a default the reader may not see
    expect((await setDefault(image.id, 'sv-SE', null)).status).toBe(200);
    const preview = (await get(
      `/entities/${entityId}/assets/preview?channel=web&locale=sv-SE`
    )) as AssetPreview;
    expect(preview.items[0]).toMatchObject({ alt: null, alt_source: null });
  });

  it('completes every record that has the image, until it is cleared', async () => {
    await call('PATCH', `${base}/asset-roles/gallery`, { alt_required: true });
    const child = await addEntity(entityId);
    const other = await addEntity(null);
    const image = await assetOf('image');
    await linked(image.id);
    const second = await call('POST', `${base}/entities/${other}/assets`, {
      asset_id: image.id,
      role: 'gallery'
    });
    expect(second.status).toBe(201);

    const missing = () => Promise.all([entityId, child, other].map(missingOf));
    const both = ['en', 'sv-SE'];
    expect(await missing()).toEqual([both, both, both]);
    await setDefault(image.id, 'en', 'A jacket');
    expect(await missing()).toEqual([['sv-SE'], ['sv-SE'], ['sv-SE']]);
    await setDefault(image.id, 'en', null);
    expect(await missing()).toEqual([both, both, both]);
  });

  it('is delivered in its locale before the text of the link in a fallback', async () => {
    const image = await assetOf('image');
    const link = await linked(image.id);
    await setAlt(link, 'en', 'My jacket');
    const preview = async () =>
      (
        (await (
          await call('GET', `${base}/entities/${entityId}/assets/preview?channel=web&locale=sv-SE`)
        ).json()) as AssetPreview
      ).items[0];
    expect(await preview()).toMatchObject({ alt: 'My jacket', alt_locale: 'en' });
    await setDefault(image.id, 'sv-SE', 'En jacka');
    expect(await preview()).toMatchObject({
      alt: 'En jacka',
      alt_locale: 'sv-SE',
      alt_source: 'asset'
    });
    await setAlt(link, 'sv-SE', 'Min jacka');
    expect(await preview()).toMatchObject({ alt: 'Min jacka', alt_source: 'link' });
  });

  it('fills what the original lacks when a duplicate is merged into it', async () => {
    await call('PATCH', `${base}/asset-roles/gallery`, { alt_required: true });
    const original = await assetOf('image');
    const duplicate = await assetOf('image');
    // Only the original is linked, so its record is rescored for the text it gains
    await linked(original.id);
    await setDefault(original.id, 'en', 'Original');
    await setDefault(duplicate.id, 'en', 'Duplicate');
    await setDefault(duplicate.id, 'sv-SE', 'Dubblett');
    expect(await missingOf(entityId)).toEqual(['sv-SE']);

    const merged = await call('POST', `${base}/assets/${duplicate.id}/merge`, {
      into: original.id
    });
    expect(merged.status, await merged.clone().text()).toBe(200);
    expect(((await merged.json()) as Asset).default_alt).toEqual({
      en: 'Original',
      'sv-SE': 'Dubblett'
    });
    expect(await missingOf(entityId)).toEqual([]);
  });

  it('takes an accepted AI suggestion, leaving the link as it is', async () => {
    const image = await assetOf('image');
    const link = await linked(image.id);
    const id = randomUUID();
    await db.ai.insertAltProposal({
      id,
      workspace_id: 'default',
      link_id: link,
      locale: 'en',
      text: 'A suggested jacket',
      provider: 'builtin',
      model: 'stub',
      input: {},
      status: 'proposed',
      requested_by: null,
      created_at: now,
      decided_by: null,
      decided_at: null
    });
    const response = await call(
      'POST',
      `${base}/entities/${entityId}/assets/${link}/alt/en/ai/${id}`,
      { decision: 'accept', target: 'asset' }
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await altOf()).toEqual([{}]);
    expect(await db.assets.listDefaultAlt('default', [image.id])).toMatchObject([
      { locale: 'en', text: 'A suggested jacket' }
    ]);
    expect((await db.ai.getAltProposal('default', id))!.status).toBe('accepted');
  });
});

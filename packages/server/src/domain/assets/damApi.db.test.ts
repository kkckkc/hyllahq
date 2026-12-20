import { randomUUID } from 'node:crypto';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import type { DamAsset, PluginDam } from '../../plugins/dams';
import { installPlugins } from '../../plugins/serverPlugin';
import { type FileStorage, streamOf } from '../../storage/fileStorage';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { publishedAsset } from '../workspacePublications/capturePublication';
import { receiveAsset, stageAsset } from '../workspacePublications/receiveAssets';
import { createAssetRenderJob } from './assetRenderJob';
import { ASSET_SCOPE } from './assetService';
import { syncDamAssets } from './damSyncJob';

const MAX_BYTES = 200_000;
const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  ASSET_MAX_FILE_BYTES: String(MAX_BYTES)
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

/** The DAM of the tests, kept in memory. */
const entries = new Map<string, { info: DamAsset; file: Uint8Array }>();
let failing: string | null = null;

const memoryDam: PluginDam = {
  code: 'dam',
  label: 'Memory DAM',
  search: async ({ text }) => ({
    assets: [...entries.values()]
      .map(entry => entry.info)
      .filter(info => info.name.includes(text ?? ''))
  }),
  get: async id => {
    if (id === failing) throw new Error('The DAM is down');
    return entries.get(id)?.info ?? null;
  },
  read: async id => streamOf(entries.get(id)!.file),
  preview: async id =>
    id === 'front' ? { content_type: 'image/png', body: streamOf(entries.get(id)!.file) } : null
};

installPlugins([{ code: 'test', dams: [memoryDam] }]);

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let admin: string;
let viewer: string;
let red: Uint8Array;
let blue: Uint8Array;

beforeAll(async () => {
  const picture = async (background: string) =>
    new Uint8Array(
      await sharp({ create: { width: 400, height: 300, channels: 3, background } })
        .png()
        .toBuffer()
    );
  red = await picture('#c04020');
  blue = await picture('#2040c0');
});

const put = (id: string, file: Uint8Array, info: Partial<DamAsset> = {}) =>
  entries.set(id, {
    file,
    info: {
      id,
      name: `${id}.png`,
      content_type: 'image/png',
      size: file.byteLength,
      revision: '1',
      tags: ['packshot'],
      licence: 'licensed',
      licence_holder: 'Studio',
      expires_at: '2099-01-01',
      ...info
    }
  });

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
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

const link = async (externalId: string) => {
  const response = await call('POST', `${base}/dams/test.dam/links`, { external_id: externalId });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Asset & { reused: boolean };
};

const get = async (id: string) =>
  (await (await call('GET', `${base}/assets/${id}`)).json()) as Asset;
const row = async (id: string) => (await db.assets.getAsset('default', id))!;
const sync = () => syncDamAssets(db, storage, MAX_BYTES);
const download = (id: string) => call('GET', `${base}/assets/${id}/file`);
const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeEach(async () => {
  entries.clear();
  failing = null;
  put('front', red);
  db = await createTestDatabase();
  storage = createMemoryStorage();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    storage,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'viewer',
    email: null,
    display_name: 'viewer',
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
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
  viewer = await login('viewer');
});

afterEach(() => db.core.close());

describe('linking from a DAM', () => {
  it('lists the DAMs, searches them and previews their assets', async () => {
    expect(await (await call('GET', `${base}/dams`)).json()).toEqual([
      { code: 'test.dam', label: 'Memory DAM', preview: true }
    ]);
    const found = await (await call('GET', `${base}/dams/test.dam/assets?q=front`)).json();
    expect(found).toMatchObject({
      items: [{ external_id: 'front', name: 'front.png', asset_id: null }],
      next_cursor: null
    });
    const preview = await call('GET', `${base}/dams/test.dam/preview?id=front`);
    expect(preview.headers.get('content-type')).toBe('image/png');
    expect((await call('GET', `${base}/dams/test.dam/preview?id=other`)).status).toBe(404);
    expect((await call('GET', `${base}/dams/test.other/assets`)).status).toBe(404);
  });

  it('refers to the file without keeping it', async () => {
    const asset = await link('front');

    expect(asset).toMatchObject({
      name: 'front.png',
      kind: 'image',
      width: 400,
      has_thumbnail: true,
      source: 'external_dam',
      licence: 'licensed',
      licence_holder: 'Studio',
      expires_at: '2099-01-01',
      tags: ['packshot'],
      reused: false,
      dam: { connector: 'test.dam', label: 'Memory DAM', external_id: 'front', missing: false }
    });
    const { file_key: fileKey } = await row(asset.id);
    expect(await storage.exists('default', ASSET_SCOPE, fileKey)).toBe(false);
    expect(await bytes(await download(asset.id))).toEqual(red);
    expect((await call('GET', `${base}/assets/${asset.id}/thumbnail`)).status).toBe(200);

    expect(await link('front')).toMatchObject({ id: asset.id, reused: true });
    const found = await (await call('GET', `${base}/dams/test.dam/assets`)).json();
    expect(found).toMatchObject({ items: [{ asset_id: asset.id }] });
  });

  it('refuses what an asset cannot be, and callers who may not edit', async () => {
    put('notes', new TextEncoder().encode('plain text notes'), { content_type: 'text/plain' });
    put('huge', red, { size: MAX_BYTES + 1 });
    for (const [id, status] of [
      ['notes', 400],
      ['huge', 400],
      ['gone', 404]
    ] as const) {
      const response = await call('POST', `${base}/dams/test.dam/links`, { external_id: id });
      expect(response.status, id).toBe(status);
    }
    const refused = await call(
      'POST',
      `${base}/dams/test.dam/links`,
      { external_id: 'front' },
      viewer
    );
    expect(refused.status).toBe(403);
  });

  it('keeps what the DAM owns read-only, but not the tags', async () => {
    const { id } = await link('front');
    const patch = (body: object) => call('PATCH', `${base}/assets/${id}`, body);

    for (const change of [{ name: 'x.png' }, { licence: 'owned' }, { expires_at: null }]) {
      expect((await patch(change)).status).toBe(409);
    }
    const replaced = await app.request(`/api${base}/assets/${id}/file`, {
      method: 'PUT',
      headers: { cookie: admin, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(blue)
    });
    expect(replaced.status).toBe(409);
    expect((await patch({ tags: ['packshot', 'mine'] })).status).toBe(200);
  });

  it('renders renditions from the DAM, but not from a file that is newer than the known one', async () => {
    const { id } = await link('front');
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
    const response = await call('PUT', `${base}/channels/web/assets`, {
      renditions: [
        {
          code: 'small',
          max_width: 100,
          max_height: 100,
          format: 'webp',
          quality: 80,
          fit: 'inside'
        }
      ],
      video: 'file',
      document: 'file',
      rules: []
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const render = () =>
      createAssetRenderJob(db, storage).handler({
        runId: 'run',
        payload: { workspaceId: 'default', assetId: id },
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

    put('front', blue);
    expect(await render()).toEqual({ skipped: true });
    put('front', red);
    expect(await render()).toMatchObject({ rendered: 1 });
  });

  it('goes with the asset when it is deleted, leaving the DAM as it was', async () => {
    const { id } = await link('front');

    expect((await call('DELETE', `${base}/assets/${id}`)).status).toBe(200);
    expect(await db.assets.listDamLinks('default')).toEqual([]);
    expect(entries.has('front')).toBe(true);
  });
});

describe('synchronising with the DAM', () => {
  it('follows the name, rights, tags and file', async () => {
    const { id } = await link('front');
    await call('PATCH', `${base}/assets/${id}`, { tags: ['packshot', 'mine'] });
    const before = await row(id);
    expect(await sync()).toEqual({ checked: 1, changed: 0, failed: 0 });

    put('front', blue, {
      name: 'new.png',
      revision: '2',
      tags: ['hero'],
      licence: 'owned',
      licence_holder: null,
      expires_at: '2030-05-01'
    });
    expect(await sync()).toEqual({ checked: 1, changed: 1, failed: 0 });

    const after = await row(id);
    expect(after).toMatchObject({
      name: 'new.png',
      tags: ['hero', 'mine'],
      licence: 'owned',
      licence_holder: null,
      expires_at: '2030-05-01'
    });
    expect(after.sha256).not.toBe(before.sha256);
    expect(await storage.exists('default', ASSET_SCOPE, after.file_key)).toBe(false);
    expect(await bytes(await download(id))).toEqual(blue);
  });

  it('marks what the DAM no longer has, and goes on past a failure', async () => {
    const front = await link('front');
    put('back', blue);
    const back = await link('back');
    entries.delete('front');
    failing = 'back';

    expect(await sync()).toEqual({ checked: 2, changed: 1, failed: 1 });
    expect((await get(front.id)).dam).toMatchObject({ missing: true, error: null });
    expect((await download(front.id)).status).toBe(404);
    expect((await get(back.id)).dam!.error).toContain('The DAM is down');

    failing = null;
    put('front', red);
    await sync();
    expect((await get(front.id)).dam).toMatchObject({ missing: false });
    expect((await get(back.id)).dam!.error).toBeNull();
  });
});

describe('publishing a linked asset', () => {
  it('passes the link on, and leaves keeping it up to date to publications', async () => {
    const { id } = await link('front');
    await db.workspaces.createWorkspace({ id: 'derived', name: 'Derived', created_at: now });
    const data = (await publishedAsset(db, 'default', id))!;
    const run = {
      workspace: 'derived',
      sourceWorkspace: 'default',
      userId: (await db.auth.listUsers())[0]!.id,
      locales: new Set<string>()
    };

    const staged = await stageAsset(db, storage, run, { ordinal: 0, source_id: id, data });
    const result = await db.core.transaction(tx => receiveAsset(tx, run, staged));

    expect(result.errors).toEqual([]);
    const [received] = (
      await db.assets.listAssets({ workspaceId: 'derived', sort: 'recent', limit: 10, offset: 0 })
    ).items;
    expect(received).toMatchObject({
      name: 'front.png',
      has_thumbnail: true,
      dam: { connector: 'test.dam', external_id: 'front', revision: '1', received: true }
    });
    expect(await sync()).toMatchObject({ checked: 1 });
  });
});

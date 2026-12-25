import type { TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { randomUUID } from 'node:crypto';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { FileStorage } from '../../storage/fileStorage';
import { bytesOf } from '../../storage/fileStorage';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { createAdminUser } from '../auth/createAdminUser';
import { ASSET_SCOPE, THUMBNAIL_SCOPE } from './assetService';
import * as renderer from './assetThumbnail';
import { createAssetThumbnailJob } from './assetThumbnailJob';
import { assetThumbnailJob, type AssetThumbnailPayload } from './assetThumbnailQueue';
import { everyDefaultAssetRole } from './defaultAssetRoles';

const MAX_BYTES = 200_000;
const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  ASSET_MAX_FILE_BYTES: String(MAX_BYTES)
});
const password = 'correct horse';
const now = new Date();

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let admin: string;
let editor: string;
let limitedEditor: string;
let viewer: string;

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

const userWith = async (username: string, role: string, catalogs: string[] = []) => {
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
    [{ role_id: role, catalogs, locales: [], attribute_groups: [] }],
    now
  );
  return login(username);
};

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const assets = '/workspaces/default/assets';

const send = (
  method: 'POST' | 'PUT',
  path: string,
  content: Uint8Array<ArrayBuffer>,
  name: string | null,
  cookie = editor
) =>
  app.request(`/api${path}`, {
    method,
    headers: {
      cookie,
      'content-type': 'application/octet-stream',
      ...(name === null ? {} : { 'content-disposition': `attachment; filename="${name}"` })
    },
    body: content
  });

const upload = async (content: Uint8Array<ArrayBuffer>, name: string | null, cookie = editor) => {
  const response = await send('POST', assets, content, name, cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Asset;
};

const ascii = (text: string) => [...text].map(char => char.charCodeAt(0));
const u32 = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff
];
const box = (type: string, content: number[]) => [
  ...u32(8 + content.length),
  ...ascii(type),
  ...content
];

const files: Record<string, Uint8Array<ArrayBuffer>> = {};

beforeAll(async () => {
  const picture = (width: number, height: number) =>
    sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 200, g: 80, b: 40 }
      }
    });
  files['png'] = new Uint8Array(await picture(800, 600).png().toBuffer());
  files['jpg'] = new Uint8Array(await picture(640, 480).jpeg().toBuffer());
  files['webp'] = new Uint8Array(await picture(300, 200).webp().toBuffer());
  files['tiff'] = new Uint8Array(await picture(100, 50).tiff().toBuffer());
  const mvhd = box('mvhd', [
    0,
    0,
    0,
    0,
    ...u32(0),
    ...u32(0),
    ...u32(1000),
    ...u32(42_000),
    ...new Array(80).fill(0)
  ]);
  files['mp4'] = new Uint8Array([
    ...box('ftyp', [...ascii('isom'), 0, 0, 2, 0, ...ascii('isommp41')]),
    ...box('mdat', new Array(2000).fill(9)),
    ...box('moov', mvhd)
  ]);
  files['pdf'] = new TextEncoder().encode('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
});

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
  expect(
    (
      await call('POST', '/workspaces/default/catalogs', {
        code: 'sweden',
        label: 'Sweden'
      })
    ).status
  ).toBe(201);
  editor = await userWith('editor', 'editor');
  limitedEditor = await userWith('limited', 'editor', ['sweden']);
  viewer = await userWith('viewer', 'viewer');
});

afterEach(() => db.core.close());

const countAssets = async () =>
  ((await (await call('GET', assets)).json()) as { total: number }).total;

const fileKeyOf = async (id: string) => (await db.assets.getAsset('default', id))!.file_key;

const queuedThumbnails = async () =>
  (await db.jobs.listRuns({ jobType: assetThumbnailJob.type, limit: 100, offset: 0 })).items;

const runThumbnail = async (
  payload: AssetThumbnailPayload,
  signal = new AbortController().signal
) =>
  createAssetThumbnailJob(db, storage, { db, maxFileBytes: MAX_BYTES }).handler({
    runId: randomUUID(),
    payload,
    attempt: 1,
    signal,
    workspaceId: null,
    createdBy: null,
    checkpoint: null,
    commitChunk: async work => {
      await db.core.transaction(async tx => {
        await work(tx);
      });
    }
  });

describe('background thumbnails', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['mp4', 'pdf'])('queues and publishes a thumbnail for %s', async extension => {
    const render = vi
      .spyOn(renderer, 'renderThumbnail')
      .mockResolvedValue(
        new Uint8Array(await sharp(files['png']!).resize(400, 300).webp().toBuffer())
      );
    const asset = await upload(files[extension]!, `asset.${extension}`);
    const key = await fileKeyOf(asset.id);
    expect(asset.has_thumbnail).toBe(false);
    expect(render).not.toHaveBeenCalled();
    const [run] = await queuedThumbnails();
    const payload = assetThumbnailJob.payloadSchema.parse(run!.payload);
    expect(payload).toEqual({ workspaceId: 'default', assetId: asset.id, fileKey: key });
    expect((await call('GET', `${assets}/${asset.id}/thumbnail`)).status).toBe(404);
    expect(await runThumbnail(payload)).toEqual({ rendered: 1 });
    expect(await runThumbnail(payload)).toEqual({ skipped: true });
    expect(render).toHaveBeenCalledTimes(1);

    const response = await call('GET', `${assets}/${asset.id}/thumbnail`, undefined, viewer);
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBe(`"${key}"`);
    expect(await sharp(new Uint8Array(await response.arrayBuffer())).metadata()).toMatchObject({
      format: 'webp',
      width: 400,
      height: 300
    });
    expect(await (await call('GET', `${assets}/${asset.id}`)).json()).toMatchObject({
      has_thumbnail: true
    });
  });

  it('leaves the icon when a renderer is unavailable', async () => {
    vi.spyOn(renderer, 'renderThumbnail').mockRejectedValue(
      new renderer.ThumbnailUnavailable('renderer missing')
    );
    const asset = await upload(files['pdf']!, 'document.pdf');
    const [run] = await queuedThumbnails();
    expect(await runThumbnail(assetThumbnailJob.payloadSchema.parse(run!.payload))).toEqual({
      skipped: true
    });
    expect((await call('GET', `${assets}/${asset.id}/thumbnail`)).status).toBe(404);
    expect(await storage.exists('default', ASSET_SCOPE, await fileKeyOf(asset.id))).toBe(true);
  });

  it('retries a failed thumbnail write and removes the preview when the asset is deleted', async () => {
    const asset = await upload(files['pdf']!, 'document.pdf');
    const [run] = await queuedThumbnails();
    const payload = assetThumbnailJob.payloadSchema.parse(run!.payload);
    vi.spyOn(renderer, 'renderThumbnail').mockResolvedValue(
      new Uint8Array(await sharp(files['png']!).resize(400, 300).webp().toBuffer())
    );
    vi.spyOn(storage, 'write').mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(runThumbnail(payload)).rejects.toThrow('storage unavailable');
    expect((await db.assets.getAsset('default', asset.id))?.has_thumbnail).toBe(false);
    expect(await runThumbnail(payload)).toEqual({ rendered: 1 });
    expect(await storage.exists('default', THUMBNAIL_SCOPE, payload.fileKey)).toBe(true);
    expect((await call('DELETE', `${assets}/${asset.id}`)).status).toBe(200);
    expect(await storage.exists('default', THUMBNAIL_SCOPE, payload.fileKey)).toBe(false);
  });

  it.each(['replace', 'delete'])(
    'discards a preview when the file is changed during rendering (%s)',
    async action => {
      const asset = await upload(files['pdf']!, 'document.pdf');
      const [run] = await queuedThumbnails();
      const payload = assetThumbnailJob.payloadSchema.parse(run!.payload);
      vi.spyOn(renderer, 'renderThumbnail').mockImplementation(async () => {
        if (action === 'replace') {
          expect(
            (await send('PUT', `${assets}/${asset.id}/file`, files['mp4']!, 'video.mp4')).status
          ).toBe(200);
        } else {
          expect((await call('DELETE', `${assets}/${asset.id}`)).status).toBe(200);
        }
        return new Uint8Array([1, 2, 3]);
      });
      expect(await runThumbnail(payload)).toEqual({ skipped: true });
      expect(await storage.exists('default', THUMBNAIL_SCOPE, payload.fileKey)).toBe(false);
      if (action === 'replace') {
        const current = await db.assets.getAsset('default', asset.id);
        expect(current?.has_thumbnail).toBe(false);
        expect(await queuedThumbnails()).toHaveLength(2);
        expect(await runThumbnail(payload)).toEqual({ skipped: true });
      }
    }
  );

  it('does not publish a cancelled render', async () => {
    const asset = await upload(files['pdf']!, 'document.pdf');
    const [run] = await queuedThumbnails();
    const payload = assetThumbnailJob.payloadSchema.parse(run!.payload);
    const abort = new AbortController();
    vi.spyOn(renderer, 'renderThumbnail').mockImplementation(async () => {
      abort.abort(new Error('cancelled'));
      return new Uint8Array([1, 2, 3]);
    });
    await expect(runThumbnail(payload, abort.signal)).rejects.toThrow('cancelled');
    expect(await storage.exists('default', THUMBNAIL_SCOPE, payload.fileKey)).toBe(false);
    expect((await db.assets.getAsset('default', asset.id))?.has_thumbnail).toBe(false);
  });
});

describe('asset upload', () => {
  it.each([
    ['png', 'image', 'image/png', { width: 800, height: 600, has_thumbnail: true }],
    ['jpg', 'image', 'image/jpeg', { width: 640, height: 480, has_thumbnail: true }],
    ['webp', 'image', 'image/webp', { width: 300, height: 200, has_thumbnail: true }],
    ['tiff', 'image', 'image/tiff', { width: 100, height: 50, has_thumbnail: true }],
    ['mp4', 'video', 'video/mp4', { duration_ms: 42_000, has_thumbnail: false, width: null }],
    ['pdf', 'document', 'application/pdf', { duration_ms: null, has_thumbnail: false }]
  ])('stores a %s file with its metadata', async (extension, kind, type, metadata) => {
    const content = files[extension]!;
    const asset = await upload(content, `fjällvind.${extension}`);

    expect(asset).toMatchObject({
      kind,
      name: `fjällvind.${extension}`,
      content_type: type,
      size: content.byteLength,
      tags: [],
      created_by: { display_name: 'editor' },
      ...metadata
    });
    const stored = await bytesOf(
      await storage.read('default', ASSET_SCOPE, await fileKeyOf(asset.id))
    );
    expect(stored).toEqual(content);
  });

  it('names an upload without a name by its type', async () => {
    expect((await upload(files['pdf']!, null)).name).toBe('upload.pdf');
  });

  it('refuses a file over the limit, and leaves nothing behind', async () => {
    const large = new Uint8Array(MAX_BYTES + 1);
    large.set(files['pdf']!);

    const response = await send('POST', assets, large, 'large.pdf');

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(await countAssets()).toBe(0);
  });

  it('refuses a file of another type, whatever it claims to be', async () => {
    const response = await send('POST', assets, new TextEncoder().encode('<svg></svg>'), 'x.jpg');

    expect(response.status).toBe(415);
    expect(await countAssets()).toBe(0);
  });

  it('refuses a damaged image', async () => {
    const response = await send('POST', assets, files['png']!.subarray(0, 50), 'cut.png');

    expect(response.status).toBe(400);
    expect(await countAssets()).toBe(0);
  });
});

describe('upload with reuse', () => {
  const reuse = async (content: Uint8Array<ArrayBuffer>, name: string) =>
    (await (await send('POST', `${assets}?reuse=exact`, content, name)).json()) as Asset & {
      reused: boolean;
    };

  it('answers with the asset that has the file, storing no copy', async () => {
    const first = await reuse(files['pdf']!, 'first.pdf');
    const second = await reuse(files['pdf']!, 'second.pdf');
    expect(first.reused).toBe(false);
    expect(second).toMatchObject({ reused: true, id: first.id, name: 'first.pdf' });
    expect(await countAssets()).toBe(1);
  });
});

describe('asset access', () => {
  it('lets viewers list and download but not change', async () => {
    const asset = await upload(files['pdf']!, 'doc.pdf');

    expect((await send('POST', assets, files['pdf']!, 'v.pdf', viewer)).status).toBe(403);
    expect(
      (await send('PUT', `${assets}/${asset.id}/file`, files['pdf']!, null, viewer)).status
    ).toBe(403);
    expect((await call('PATCH', `${assets}/${asset.id}`, { tags: ['x'] }, viewer)).status).toBe(
      403
    );
    expect((await call('DELETE', `${assets}/${asset.id}`, undefined, viewer)).status).toBe(403);
    expect((await call('GET', assets, undefined, viewer)).status).toBe(200);
    expect((await call('GET', `${assets}/${asset.id}/file`, undefined, viewer)).status).toBe(200);
  });

  it('lets an editor limited to some catalogs upload', async () => {
    await upload(files['pdf']!, 'limited.pdf', limitedEditor);
  });

  it('refuses callers who are not signed in', async () => {
    const response = await app.request(`/api${assets}`, {
      method: 'POST',
      body: files['pdf']!
    });

    expect(response.status).toBe(401);
  });

  it('keeps assets to their workspace', async () => {
    await db.workspaces.createWorkspace({
      id: 'hemma',
      name: 'Hemma',
      created_at: now
    });
    const response = await send('POST', '/workspaces/hemma/assets', files['pdf']!, 'h.pdf', admin);
    const other = (await response.json()) as Asset;

    expect((await call('GET', `${assets}/${other.id}`)).status).toBe(404);
    expect((await call('GET', `${assets}/${other.id}/file`)).status).toBe(404);
    expect((await call('DELETE', `${assets}/${other.id}`)).status).toBe(404);
    expect((await send('PUT', `${assets}/${other.id}/file`, files['pdf']!, null)).status).toBe(404);
    expect(await countAssets()).toBe(0);
    expect((await send('POST', '/workspaces/hemma/assets', files['pdf']!, 'x.pdf')).status).toBe(
      403
    );
  });
});

describe('the asset library', () => {
  it('filters on kind, tags and name, and sorts by recency or size', async () => {
    const png = await upload(files['png']!, 'moss_front.png');
    const pdf = await upload(files['pdf']!, 'size_chart.pdf');
    const mp4 = await upload(files['mp4']!, 'Moss_Teaser.mp4');
    await call('PATCH', `${assets}/${png.id}`, { tags: ['Moss', ' front '] });
    await call('PATCH', `${assets}/${mp4.id}`, { tags: ['moss'] });
    const names = async (query: string) =>
      ((await (await call('GET', `${assets}?${query}`)).json()).items as Asset[]).map(a => a.name);

    expect(await names('kind=video')).toEqual(['Moss_Teaser.mp4']);
    expect(await names('tags=moss&sort=largest')).toEqual(['moss_front.png', 'Moss_Teaser.mp4']);
    expect(await names('tags=moss,front')).toEqual(['moss_front.png']);
    expect(await names('q=moss&sort=largest')).toEqual(['moss_front.png', 'Moss_Teaser.mp4']);
    expect(await names('sort=largest')).toEqual([
      'moss_front.png',
      'Moss_Teaser.mp4',
      'size_chart.pdf'
    ]);
    expect(await names('limit=1&offset=2&sort=largest')).toEqual(['size_chart.pdf']);
    expect((await (await call('GET', `${assets}?limit=1`)).json()).total).toBe(3);
    expect(await (await call('GET', '/workspaces/default/asset-tags')).json()).toEqual([
      { tag: 'front', count: 1 },
      { tag: 'moss', count: 2 }
    ]);
    expect((await (await call('GET', `${assets}/${pdf.id}`)).json()).name).toBe('size_chart.pdf');
  });

  it('renames an asset and refuses bad tags', async () => {
    const asset = await upload(files['pdf']!, 'a.pdf');

    const renamed = await call('PATCH', `${assets}/${asset.id}`, { name: ' b/c.pdf ' }, editor);
    expect((await renamed.json()).name).toBe('c.pdf');
    expect((await call('PATCH', `${assets}/${asset.id}`, { tags: ['a,b'] })).status).toBe(400);
    expect((await call('PATCH', `${assets}/${asset.id}`, { tags: [''] })).status).toBe(400);
    expect((await call('PATCH', `${assets}/${randomUUID()}`, { tags: ['x'] })).status).toBe(404);
  });
});

describe('asset files', () => {
  it('redirects a download to a pre-signed URL when storage offers one', async () => {
    const asset = await upload(files['jpg']!, 'front.jpg');
    const key = await fileKeyOf(asset.id);
    storage.presignDownload = async (workspace, scope, name, options) =>
      `https://files.example/${workspace}/${scope}/${name}?type=${encodeURIComponent(options.contentType)}`;

    const response = await call('GET', `${assets}/${asset.id}/file`);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      `https://files.example/default/${ASSET_SCOPE}/${key}?type=image%2Fjpeg`
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    // Access is still checked before any redirect
    expect((await call('GET', `${assets}/${randomUUID()}/file`)).status).toBe(404);
    expect((await call('GET', `${assets}/${asset.id}/file`, undefined, 'bad=1')).status).toBe(401);
  });

  it('downloads the file with its name and type', async () => {
    const asset = await upload(files['jpg']!, 'fjällvind front.jpg');

    const response = await call('GET', `${assets}/${asset.id}/file`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('content-length')).toBe(String(files['jpg']!.byteLength));
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="fj_llvind front.jpg"; filename*=UTF-8''fj%C3%A4llvind%20front.jpg`
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(files['jpg']);
  });

  it('serves the thumbnail of an image, and none for other kinds', async () => {
    const image = await upload(files['png']!, 'a.png');
    const document = await upload(files['pdf']!, 'b.pdf');

    const response = await call('GET', `${assets}/${image.id}/thumbnail`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    const thumbnail = await sharp(new Uint8Array(await response.arrayBuffer())).metadata();
    expect(thumbnail).toMatchObject({
      format: 'webp',
      width: 400,
      height: 300
    });

    const cached = await app.request(`/api${assets}/${image.id}/thumbnail`, {
      headers: {
        cookie: admin,
        'if-none-match': response.headers.get('etag')!
      }
    });
    expect(cached.status).toBe(304);
    expect((await call('GET', `${assets}/${document.id}/thumbnail`)).status).toBe(404);
  });

  it('replaces the file, keeping the asset and removing the old file', async () => {
    const asset = await upload(files['png']!, 'front.png');
    await call('PATCH', `${assets}/${asset.id}`, { tags: ['moss'] });
    const oldKey = await fileKeyOf(asset.id);

    const response = await send('PUT', `${assets}/${asset.id}/file`, files['pdf']!, null);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: asset.id,
      name: 'front.png',
      kind: 'document',
      content_type: 'application/pdf',
      width: null,
      has_thumbnail: false,
      tags: ['moss']
    });
    expect(await storage.exists('default', ASSET_SCOPE, oldKey)).toBe(false);
    expect(await storage.exists('default', THUMBNAIL_SCOPE, oldKey)).toBe(false);
    const download = await call('GET', `${assets}/${asset.id}/file`);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(files['pdf']);
  });

  it('keeps the old file when a replacement is refused', async () => {
    const asset = await upload(files['png']!, 'front.png');
    const oldKey = await fileKeyOf(asset.id);

    const response = await send(
      'PUT',
      `${assets}/${asset.id}/file`,
      new Uint8Array([1, 2, 3]),
      null
    );

    expect(response.status).toBe(415);
    expect(await fileKeyOf(asset.id)).toBe(oldKey);
    expect(await storage.exists('default', ASSET_SCOPE, oldKey)).toBe(true);
  });

  /** A record to link assets on. */
  const record = async (asset_roles: TypeAssetRoles = everyDefaultAssetRole()) => {
    const [entityTypeId, familyId, id] = [randomUUID(), randomUUID(), randomUUID()];
    const shared = { workspace_id: 'default', created_at: now, updated_at: now };
    const named = { code: 'linked', label: 'Linked', sort_order: 0 };
    await db.entities.createEntityType({
      ...shared,
      ...named,
      id: entityTypeId,
      plugin: null,
      asset_roles
    });
    await db.entities.createFamily({
      ...shared,
      ...named,
      id: familyId,
      entity_type_id: entityTypeId,
      is_default: true
    });
    await db.entities.createEntity({
      ...shared,
      id,
      entity_type_id: entityTypeId,
      family_id: familyId,
      parent_id: null,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft'
    });
    return id;
  };

  const linkOn = async (entityId: string, assetId: string, role: string) => {
    const response = await call('POST', `/workspaces/default/entities/${entityId}/assets`, {
      asset_id: assetId,
      role
    });
    expect(response.status, await response.clone().text()).toBe(201);
  };

  it('refuses a file of a kind that a role of the asset does not take', async () => {
    const asset = await upload(files['png']!, 'front.png');
    const entityId = await record();
    await linkOn(entityId, asset.id, 'size_chart');
    await linkOn(entityId, asset.id, 'gallery');
    const oldKey = await fileKeyOf(asset.id);
    const writes = vi.spyOn(storage, 'write');

    const response = await send('PUT', `${assets}/${asset.id}/file`, files['pdf']!, null);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "The asset is linked in the role 'gallery', which does not take a document"
    });
    expect(await fileKeyOf(asset.id)).toBe(oldKey);
    expect(await storage.exists('default', ASSET_SCOPE, oldKey)).toBe(true);
    expect(await storage.exists('default', THUMBNAIL_SCOPE, oldKey)).toBe(true);
    expect(writes).toHaveBeenCalled();
    for (const [workspaceId, scope, key] of writes.mock.calls) {
      expect(await storage.exists(workspaceId, scope, key)).toBe(false);
    }
  });

  it('replaces a linked file with one of a kind that every role of it takes', async () => {
    const asset = await upload(files['png']!, 'sizes.png');
    await linkOn(await record(), asset.id, 'size_chart');

    const response = await send('PUT', `${assets}/${asset.id}/file`, files['pdf']!, null);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ kind: 'document' });
  });

  it('refuses a file of a kind that the type of a linked record does not accept', async () => {
    const asset = await upload(files['png']!, 'sizes.png');
    await linkOn(await record([{ role: 'size_chart', kinds: ['image'] }]), asset.id, 'size_chart');

    const response = await send('PUT', `${assets}/${asset.id}/file`, files['pdf']!, null);

    expect(response.status).toBe(409);
    expect((await response.json()) as object).toMatchObject({
      message: expect.stringContaining('does not take a document there')
    });
  });

  it('deletes an asset and removes its files from storage', async () => {
    const asset = await upload(files['png']!, 'front.png');
    const key = await fileKeyOf(asset.id);

    expect((await call('DELETE', `${assets}/${asset.id}`, undefined, editor)).status).toBe(200);

    expect(await storage.exists('default', ASSET_SCOPE, key)).toBe(false);
    expect(await storage.exists('default', THUMBNAIL_SCOPE, key)).toBe(false);
    expect((await call('GET', `${assets}/${asset.id}`)).status).toBe(404);
    expect((await call('GET', `${assets}/${asset.id}/file`)).status).toBe(404);
  });
});

describe('usage rights', () => {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const patch = (id: string, body: unknown, cookie = editor) =>
    call('PATCH', `${assets}/${id}`, body, cookie);
  const names = async (query: string) =>
    ((await (await call('GET', `${assets}?${query}`)).json()) as { items: Asset[] }).items.map(
      item => item.name
    );

  it('starts with an unknown licence and no expiry', async () => {
    const asset = await upload(files['png']!, 'front.png');
    expect(asset).toMatchObject({
      source: 'uploaded',
      licence: 'unknown',
      licence_holder: null,
      licence_note: null,
      expires_at: null,
      rights_status: 'unknown'
    });
  });

  it('records source, licence and expiry, and clears the expiry again', async () => {
    const asset = await upload(files['png']!, 'front.png');
    const response = await patch(asset.id, {
      source: 'external_dam',
      licence: 'licensed',
      licence_holder: 'Studio Nord',
      licence_note: 'Web and print',
      expires_at: day(200)
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      source: 'external_dam',
      licence: 'licensed',
      licence_holder: 'Studio Nord',
      licence_note: 'Web and print',
      expires_at: day(200),
      rights_status: 'ok'
    });
    const cleared = await patch(asset.id, { expires_at: null, licence_holder: '' });
    expect(await cleared.json()).toMatchObject({
      expires_at: null,
      licence_holder: null,
      licence: 'licensed'
    });
  });

  it('rejects a malformed date, an unknown licence and a viewer', async () => {
    const asset = await upload(files['png']!, 'front.png');
    expect((await patch(asset.id, { expires_at: '12/12/2026' })).status).toBe(400);
    expect((await patch(asset.id, { expires_at: '2026-02-31' })).status).toBe(400);
    expect((await patch(asset.id, { licence: 'free' })).status).toBe(400);
    expect((await patch(asset.id, { licence: 'owned' }, viewer)).status).toBe(403);
  });

  it('filters on expiring, expired and unknown rights', async () => {
    const mark = async (name: string, fields: object) =>
      patch((await upload(files['png']!, name)).id, fields);
    await mark('soon.png', { licence: 'owned', expires_at: day(10) });
    await mark('today.png', { licence: 'owned', expires_at: day(0) });
    await mark('gone.png', { licence: 'owned', expires_at: day(-1) });
    await mark('later.png', { licence: 'licensed', expires_at: day(90) });
    await mark('unclear.png', { licence: 'unknown' });
    await mark('unclear-soon.png', { licence: 'unknown', expires_at: day(5) });

    expect((await names('rights=expiring')).sort()).toEqual(
      ['today.png', 'soon.png', 'unclear-soon.png'].sort()
    );
    expect(await names('rights=expired')).toEqual(['gone.png']);
    expect(await names('rights=unknown')).toEqual(['unclear.png']);
    expect((await call('GET', `${assets}?rights=nope`)).status).toBe(400);
  });
});

describe('duplicate and unused assets', () => {
  // A picture with structure, so that a resized copy hashes like it and other pictures do not
  const shapes = (svg: string, width: number) =>
    sharp(Buffer.from(svg))
      .resize(width)
      .png()
      .toBuffer()
      .then(buffer => new Uint8Array(buffer));
  const front = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
    <rect width="400" height="300" fill="#ddd"/><circle cx="120" cy="100" r="70" fill="#222"/>
    <rect x="220" y="140" width="140" height="120" fill="#777"/></svg>`;
  const back = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
    <rect width="400" height="300" fill="#111"/><rect x="10" y="200" width="380" height="80" fill="#eee"/>
    <circle cx="320" cy="60" r="40" fill="#999"/></svg>`;

  const listed = async (query: string) =>
    (await (await call('GET', `${assets}?${query}`)).json()) as {
      items: Asset[];
      counts: { unused: number; possible_duplicates: number };
    };

  it('warns of the same file, and of a resized copy, and leaves other uploads alone', async () => {
    const original = await upload(await shapes(front, 400), 'front.png');
    expect(original.duplicate_of).toBeNull();

    const same = await upload(await shapes(front, 400), 'front again.png');
    expect(same.duplicate_of).toEqual({ id: original.id, name: 'front.png', kind: 'exact' });

    const resized = await upload(await shapes(front, 200), 'front small.png');
    expect(resized.duplicate_of).toMatchObject({ id: original.id, kind: 'near' });

    expect((await upload(await shapes(back, 400), 'back.png')).duplicate_of).toBeNull();
    expect((await upload(files['pdf']!, 'a.pdf')).duplicate_of).toBeNull();
    expect((await upload(files['pdf']!, 'b.pdf')).duplicate_of).toMatchObject({ kind: 'exact' });
  });

  it('filters on possible duplicates and unused assets, with counts', async () => {
    const original = await upload(await shapes(front, 400), 'front.png');
    const copy = await upload(await shapes(front, 400), 'copy.png');
    await upload(await shapes(back, 400), 'back.png');

    const duplicates = await listed('duplicates=possible');
    expect(duplicates.items.map(item => item.id)).toEqual([copy.id]);
    expect(duplicates.counts).toEqual({ unused: 3, possible_duplicates: 1 });
    expect((await listed('usage=unused')).items).toHaveLength(3);
    expect(original.id).toBeDefined();
  });

  it('marks an asset as not a duplicate, and does not flag it again', async () => {
    await upload(await shapes(front, 400), 'front.png');
    const copy = await upload(await shapes(front, 400), 'copy.png');

    const response = await send(
      'POST',
      `${assets}/${copy.id}/not-duplicate`,
      new Uint8Array(),
      null
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as Asset).duplicate_of).toBeNull();
    expect((await listed('duplicates=possible')).counts.possible_duplicates).toBe(0);
    expect((await call('POST', `${assets}/${randomUUID()}/not-duplicate`)).status).toBe(404);
    expect(
      (await call('POST', `${assets}/${copy.id}/not-duplicate`, undefined, viewer)).status
    ).toBe(403);
  });

  it('merges a duplicate into the original and removes its files', async () => {
    const original = await upload(await shapes(front, 400), 'front.png');
    const copy = await upload(await shapes(front, 400), 'copy.png');
    const copyKey = await fileKeyOf(copy.id);

    const response = await call('POST', `${assets}/${copy.id}/merge`, { into: original.id });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ id: original.id });
    expect(await countAssets()).toBe(1);
    await expect(storage.read('default', ASSET_SCOPE, copyKey)).rejects.toThrow();
  });

  it('deletes unused assets in bulk and reports those it skipped', async () => {
    const [a, b] = [
      await upload(await shapes(front, 400), 'a.png'),
      await upload(await shapes(back, 400), 'b.png')
    ];
    const key = await fileKeyOf(a.id);
    const unknown = randomUUID();

    const response = await call('POST', `${assets}/delete-unused`, { ids: [a.id, unknown] });

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({ deleted: [a.id], skipped: [unknown] });
    expect(await countAssets()).toBe(1);
    await expect(storage.read('default', ASSET_SCOPE, key)).rejects.toThrow();
    expect((await call('POST', `${assets}/delete-unused`, { ids: [b.id] }, viewer)).status).toBe(
      403
    );
  });
});

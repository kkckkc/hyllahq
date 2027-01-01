import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  DeliveryRejection,
  DeliveryRun,
  DeliveryTarget
} from '../../api-types/src/deliveriesContract';
import type {
  ReleaseRollback,
  WorkspaceRelease
} from '../../api-types/src/workspaceReleasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import {
  type AssetFileReader,
  createAssetFileReader
} from '@hyllahq/server/domain/assets/assetFileReader';
import { removeReplacedFile } from '@hyllahq/server/domain/assets/assetService';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';
import { renditionSpec } from '@hyllahq/server/domain/assets/resolveChannelAssets';
import { createRetiredRenditionsJob } from '@hyllahq/server/domain/assets/retiredRenditions';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { DeliveryError } from '@hyllahq/server/domain/deliveries/deliveryErrors';
import { defaultUploaders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { layoutOf } from '@hyllahq/server/domain/deliveries/fastPathPlan';
import {
  type AssetUploader,
  FileRefusedError
} from '@hyllahq/server/domain/deliveries/senders/assetUploader';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import {
  FileNotFoundError,
  type FileStorage,
  streamOf,
  bytesOf
} from '@hyllahq/server/storage/fileStorage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';

const base = '/workspaces/default';
const deliveries = `${base}/channels/web/deliveries`;
let config: ReturnType<typeof loadServerConfig>;
let root: string;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let a: string;
let b: string;
/** What is in storage, by scope and key. */
let files: Map<string, Uint8Array>;
let uploaders: { local?: AssetUploader };
let open: AssetFileReader | undefined;
let budgetMs: number | undefined;
/** How far ahead the worker is, which makes it time for a retry. */
let ahead: number;

const storage: FileStorage = {
  read: async (_workspace, scope, name) => {
    const found = files.get(`${scope}/${name}`);
    if (found === undefined) throw new FileNotFoundError(name);
    return streamOf(found);
  },
  exists: async (_workspace, scope, name) => files.has(`${scope}/${name}`),
  write: async (_workspace, scope, name, content) => {
    const bytes = await bytesOf(content);
    files.set(`${scope}/${name}`, bytes);
    return { size: bytes.byteLength };
  },
  delete: async (_workspace, scope, name) => void files.delete(`${scope}/${name}`),
  deleteAll: async () => undefined
};

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};

const post = <T>(path: string, body: unknown = {}) => json<T>(call('POST', path, body));

const runJobs = async (passes = 3) => {
  const server = createJobServer({
    db,
    definitions: [
      createReleaseJob(db),
      createFastPathJob(db, config),
      createDeliveryJob(db, config, undefined, {
        open: open ?? createAssetFileReader(db, storage, { db, maxFileBytes: 1_000_000 }),
        uploaders: { ...defaultUploaders, ...uploaders },
        ...(budgetMs === undefined ? {} : { budgetMs })
      }),
      createPublicationJob(db, config)
    ],
    now: () => new Date(Date.now() + ahead),
    id: 'uploads-worker',
    name: 'Uploads worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  for (let pass = 0; pass < passes; pass++) {
    await server.poll();
    await server.idle();
  }
};

const setTitle = (id: string, value: string) =>
  json(call('PUT', `${base}/entities/${id}/values/${title}/*/*/*`, { value }));

const newProduct = async (name: string) => {
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  await setTitle(id, name);
  return id;
};

const signIn = async (username: string) => {
  const session = await call('POST', '/auth/login', { username, password: 'correct horse' });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

beforeEach(async () => {
  files = new Map();
  uploaders = {};
  open = undefined;
  budgetMs = undefined;
  ahead = 10_000;
  root = await mkdtemp(join(tmpdir(), 'hyllahq-uploads-'));
  config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), DEV_DELIVERY_DIR: root });
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password: 'correct horse'
  });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  await signIn('admin');
  for (const code of ['en', 'sv']) await post(`${base}/locales`, { code, label: code });
  for (const [code, label] of [
    ['web', 'Web'],
    ['app', 'App']
  ]) {
    await post(`${base}/channels`, { code, label, locale_codes: ['en', 'sv'] });
  }
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  typeId = (
    await post<{ id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id],
      asset_roles: everyDefaultAssetRole()
    })
  ).id;
  const newAttribute = async (code: string, type = 'text', settings = {}) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type,
        config: settings,
        group_ids: [group.id]
      })
    ).id;
  title = await newAttribute('title');
  a = await newProduct('Chair');
  b = await newProduct('Table');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.core.close();
  await rm(root, { recursive: true, force: true });
});

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const put = (scope: string, key: string, text: string) =>
  files.set(`${scope}/${key}`, new TextEncoder().encode(text));

const rendition = (code: string) => ({
  code,
  format: 'jpg' as const,
  max_width: 80,
  max_height: 80,
  fit: 'inside' as const,
  quality: 80
});

const newAsset = async (id: string, kind: 'image' | 'document', text = id) => {
  const at = new Date();
  await db.assets.createAsset({
    id,
    workspace_id: 'default',
    kind,
    name: id,
    content_type: kind === 'image' ? 'image/jpeg' : 'application/pdf',
    size: text.length,
    sha256: sha(text),
    file_key: `${id}-key`,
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
    created_at: at,
    updated_at: at
  });
  put('assets', `${id}-key`, text);
};

/** Has the renditions of the image made from its current file, as the job does. */
const render = async (id: string) => {
  const asset = (await db.assets.getAsset('default', id))!;
  const made = await db.assetDelivery.listRenditions('default', { assetIds: [id] });
  for (const code of ['feed', 'thumb']) {
    const before = made.find(row => row.rendition_code === code);
    if (before !== undefined) await db.assetDelivery.retireRendition(before, new Date());
    const file_key = `${asset.sha256.slice(0, 8)}-${id}-${code}`;
    const text = `${asset.sha256} ${code}`;
    await db.assetDelivery.upsertRendition({
      workspace_id: 'default',
      asset_id: id,
      channel_code: 'web',
      rendition_code: code,
      file_key,
      content_type: 'image/jpeg',
      width: 8,
      height: 6,
      size: text.length,
      source_sha256: asset.sha256,
      spec: renditionSpec(rendition(code)),
      created_at: new Date()
    });
    put('asset-renditions', file_key, text);
  }
};

const newImage = async (id: string) => {
  await newAsset(id, 'image');
  await render(id);
};

/** Gives the asset another file, as an upload or the DAM does. */
const replace = async (id: string, text: string) => {
  const {
    created_by_name: _,
    usage_count: __,
    ...asset
  } = (await db.assets.getAsset('default', id))!;
  const file_key = `${id}-${sha(text).slice(0, 8)}`;
  put('assets', file_key, text);
  await db.assets.updateAsset({ ...asset, file_key, sha256: sha(text), size: text.length });
  await removeReplacedFile(db, storage, 'default', { asset_id: id, file_key: asset.file_key });
  if (asset.kind === 'image') await render(id);
};

const expire = async (id: string) => {
  const {
    created_by_name: _,
    usage_count: __,
    ...asset
  } = (await db.assets.getAsset('default', id))!;
  await db.assets.updateAsset({ ...asset, expires_at: '2020-01-01' });
};

const link = (entity: string, asset: string, role: string) =>
  post(`${base}/entities/${entity}/assets`, { asset_id: asset, role });

const uploads = { method: 'local', follows: 'live', locale: 'en', assets: 'files' };

const newTarget = (name: string, more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(deliveries, { name, ...uploads, config: { path: name }, ...more });

const latestOf = async ({ id }: DeliveryTarget) =>
  (await json<DeliveryRun[]>(call('GET', `${deliveries}/${id}/runs`)))[0]!;

const deliver = async (target: DeliveryTarget, input: Record<string, unknown> = {}) => {
  await post(`${deliveries}/${target.id}/run`, input);
  await runJobs();
  return latestOf(target);
};

const rejectionsOf = async (target: DeliveryTarget, run: DeliveryRun) =>
  (
    await json<{ items: DeliveryRejection[] }>(
      call('GET', `${deliveries}/${target.id}/runs/${run.id}/rejections`)
    )
  ).items;

const namesIn = async (...path: string[]) =>
  (await readdir(join(root, ...path)).catch(() => [])).sort();
const uploaded = (target: DeliveryTarget) => namesIn(target.name, 'assets');
const dataFiles = async (target: DeliveryTarget) =>
  (await namesIn(target.name)).filter(name => name !== 'assets');

/** Every path that the file has. */
const pathsIn = (text: string) => [...new Set(text.match(/assets\/[\w.-]+/g) ?? [])].sort();

/** What the run wrote, once it is known that each file it refers to is there. */
const written = async (run: DeliveryRun) => {
  const text = await readFile(run.written_path!, 'utf8');
  for (const path of pathsIn(text)) await readFile(join(dirname(run.written_path!), path));
  return text;
};

type Row = { entity_id: string; assets: { id: string; path?: string; renditions?: unknown[] }[] };

const uploaderThat =
  (fail: (path: string, nth: number) => Error | undefined): AssetUploader =>
  (request, use) => {
    let count = 0;
    return defaultUploaders.local(request, real =>
      use(async (file, content) => {
        const error = fail(file.path, ++count);
        if (error !== undefined) throw error;
        await real(file, content);
      })
    );
  };

beforeEach(async () => {
  await json(
    call('PUT', `${base}/channels/web/assets`, {
      renditions: [rendition('feed'), rendition('thumb')],
      video: 'link',
      document: 'file',
      rules: [],
      // Uploading needs no public links
      public_images: false
    })
  );
  await newImage('front');
  await newImage('side');
  await newAsset('manual', 'document');
  await link(a, 'front', 'main');
  await link(a, 'manual', 'care_instructions');
  await link(b, 'side', 'main');
});

it('uploads what the data file refers to, by path, and only once', async () => {
  const target = await newTarget('json');
  const first = await deliver(target);
  expect(first).toMatchObject({
    status: 'succeeded',
    records: 2,
    assets_uploaded: 5,
    assets_skipped: 0,
    assets_failed: 0
  });
  const row = (JSON.parse(await written(first)) as Row[]).find(one => one.entity_id === a)!;
  const manual = row.assets.find(({ id }) => id === 'manual')!;
  expect(manual.path).toBe(`assets/manual-${sha('manual').slice(0, 16)}.pdf`);
  expect(row.assets.find(({ id }) => id === 'front')!.renditions).toEqual([
    {
      code: 'feed',
      path: expect.stringMatching(/^assets\/front-feed-\w{16}\.jpg$/),
      width: 8,
      height: 6
    },
    {
      code: 'thumb',
      path: expect.stringMatching(/^assets\/front-thumb-\w{16}\.jpg$/),
      width: 8,
      height: 6
    }
  ]);
  expect(await readFile(join(root, 'json', manual.path!), 'utf8')).toBe('manual');
  expect(await uploaded(target)).toHaveLength(5);

  expect(await deliver(target)).toMatchObject({ assets_uploaded: 0, assets_skipped: 5 });
  // Somewhere else has none of them
  await json(call('PATCH', `${deliveries}/${target.id}`, { config: { path: 'moved' } }));
  const moved = await deliver(target);
  expect(moved).toMatchObject({ assets_uploaded: 5, assets_skipped: 0 });
  await written(moved);
});

it('uploads only what a CSV file or a layout refers to', async () => {
  const csv = await deliver(await newTarget('csv', { format: 'csv' }));
  // The first rendition of each image, and the document
  expect(csv.assets_uploaded).toBe(3);
  expect(pathsIn(await written(csv))).toHaveLength(3);
  const source = { type: 'assets', role: 'main', part: 'url', rendition: 'thumb', first: true };
  const laidOut = await deliver(
    await newTarget('layout', { output_template: [{ name: 'photo', source }] })
  );
  expect(laidOut.assets_uploaded).toBe(2);
  expect(pathsIn(await written(laidOut)).every(path => path.includes('-thumb-'))).toBe(true);
});

it('sends a record again when its image is replaced, and uploads only that image', async () => {
  const target = await newTarget('changes', { send: 'changes' });
  await deliver(target);
  expect(await deliver(target)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await replace('front', 'another front');
  const run = await deliver(target);
  expect(run).toMatchObject({ records: 1, assets_uploaded: 2, assets_skipped: 1 });
  await written(run);
  // Rendered again the same, it keeps its name
  await render('front');
  expect(await deliver(target)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
});

it('sends no data file when the connection fails, and goes on from there', async () => {
  const target = await newTarget('dropped');
  uploaders = {
    local: uploaderThat((_, nth) => (nth > 2 ? new DeliveryError('Connection lost') : undefined))
  };
  await post(`${deliveries}/${target.id}/run`);
  await runJobs();
  expect(await latestOf(target)).toMatchObject({
    status: 'queued',
    error: 'Connection lost',
    assets_uploaded: 2
  });
  expect(await dataFiles(target)).toEqual([]);
  const tried: string[] = [];
  uploaders = { local: uploaderThat(path => void tried.push(path)) };
  ahead = 10 * 60_000;
  await runJobs();
  expect(tried).toHaveLength(3);
  const run = await latestOf(target);
  expect(run).toMatchObject({ status: 'succeeded', assets_uploaded: 5, assets_skipped: 0 });
  await written(run);
});

it.each(['everything', 'changes'])(
  'holds back only the records of a file that fails, until it works, sending %s',
  async send => {
    const target = await newTarget('refused', { send });
    uploaders = {
      local: uploaderThat(path =>
        path.includes('front-thumb') ? new FileRefusedError('No') : undefined
      )
    };
    const run = await deliver(target);
    expect(run).toMatchObject({
      status: 'succeeded',
      records: 1,
      rejected_records: 1,
      assets_uploaded: 4,
      assets_failed: 1
    });
    expect(await rejectionsOf(target, run)).toEqual([
      { entity_id: a, field: 'front', reason: { code: 'asset', problem: 'refused' } }
    ]);
    expect(await written(run)).not.toContain(a);
    uploaders = {};
    const next = await deliver(target);
    expect(next).toMatchObject({ rejected_records: 0, assets_uploaded: 1 });
    expect(await written(next)).toContain(a);
  }
);

it('tells what is wrong with a file that cannot be read', async () => {
  const target = await newTarget('unread');
  files.delete('assets/manual-key');
  const gone = await deliver(target);
  expect(await rejectionsOf(target, gone)).toMatchObject([
    { field: 'manual', reason: { problem: 'missing' } }
  ]);
  put('assets', 'manual-key', 'something else');
  const changed = await deliver(target);
  expect(await rejectionsOf(target, changed)).toMatchObject([
    { field: 'manual', reason: { problem: 'changed' } }
  ]);
  expect((await uploaded(target)).some(name => name.startsWith('manual'))).toBe(false);
  expect((await uploaded(target)).some(name => name.endsWith('.part'))).toBe(false);
});

it('fails when the destination takes none of the files', async () => {
  const target = await newTarget('full');
  uploaders = { local: uploaderThat(() => new FileRefusedError('No')) };
  await post(`${deliveries}/${target.id}/run`);
  await runJobs();
  expect(await latestOf(target)).toMatchObject({
    status: 'queued',
    error: 'The destination does not take the files of assets'
  });
  expect(await dataFiles(target)).toEqual([]);
});

it('has no path to what is not rendered or may no longer be used', async () => {
  await newAsset('late', 'image');
  await link(a, 'late', 'gallery');
  await expire('front');
  const target = await newTarget('held', { send: 'changes' });
  const first = await deliver(target);
  expect(await written(first)).not.toMatch(/late|front/);
  await render('late');
  const run = await deliver(target);
  expect(run).toMatchObject({ records: 1, assets_uploaded: 2 });
  expect(await written(run)).toContain('assets/late-feed-');
});

it('uploads nothing with the updates of the fast path', async () => {
  const target = await newTarget('fast', {
    fast_path: { fields: [title], key_fields: [], interval_minutes: 5 }
  });
  await deliver(target);
  await newImage('extra');
  await link(a, 'extra', 'gallery');
  await setTitle(a, 'Stool');
  const schedule = (await db.jobs.listSchedules()).find(one => one.name.includes(target.id))!;
  await triggerSchedule(db, schedule.id);
  await runJobs();
  const run = await latestOf(target);
  expect(run).toMatchObject({ fast_path: true, status: 'succeeded', assets_uploaded: 0 });
  expect((await uploaded(target)).some(name => name.startsWith('extra'))).toBe(false);
});

it('goes on in another attempt when there is too much for one, without using them up', async () => {
  const target = await newTarget('long');
  budgetMs = -1;
  await post(`${deliveries}/${target.id}/run`);
  await runJobs(1);
  const begun = await latestOf(target);
  expect(begun).toMatchObject({ status: 'queued', error: null });
  expect(begun.assets_uploaded).toBeGreaterThan(0);
  expect(begun.assets_uploaded).toBeLessThan(5);
  expect(await dataFiles(target)).toEqual([]);
  await runJobs(10);
  const run = await latestOf(target);
  expect(run).toMatchObject({ status: 'succeeded', assets_uploaded: 5 });
  await written(run);
});

it('uploads all again when asked, without sending data', async () => {
  const other = await newTarget('links', { assets: 'links' });
  expect(
    (await call('POST', `${deliveries}/${other.id}/run`, { upload_assets: true })).status
  ).toBe(400);
  for (const more of [{}, { send: 'changes' }]) {
    const target = await newTarget(`again${Object.keys(more).length}`, more);
    expect(
      (await call('POST', `${deliveries}/${target.id}/run`, { upload_assets: true })).status
    ).toBe(400);
    await deliver(target);
    const before = await db.listings.listed(target.id);
    const baseline = await db.deliveries.getBaseline(target.id);
    const sent = await dataFiles(target);
    await rm(join(root, target.name, 'assets'), { recursive: true });
    const run = await deliver(target, { upload_assets: true });
    expect(run).toMatchObject({
      status: 'succeeded',
      assets_only: true,
      records: 0,
      assets_uploaded: 5
    });
    expect(await uploaded(target)).toHaveLength(5);
    expect(await dataFiles(target)).toEqual(sent);
    expect(await db.listings.listed(target.id)).toEqual(before);
    expect(await db.deliveries.getBaseline(target.id)).toEqual(baseline);
    if (more.send) {
      expect(await deliver(target)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
    }
  }
});

it('releases and rolls back the files as they were captured', async () => {
  const target = await newTarget('released', { follows: 'releases', rollback: 'empty' });
  const releases = `${base}/releases`;
  const releaseOf = (id: string) => json<WorkspaceRelease>(call('GET', `${releases}/${id}`));
  const publish = async () => {
    const { id } = await post<WorkspaceRelease>(releases, {
      name: 'Launch',
      selection: { entity_type_id: typeId, ids: [a] },
      options: { timing: { mode: 'now' }, targets: [target.id] }
    });
    await runJobs();
    const { revision } = await releaseOf(id);
    await post(`${releases}/${id}/confirm`, { revision });
    await runJobs(10);
    return releaseOf(id);
  };
  await publish();
  const first = await latestOf(target);
  expect(first).toMatchObject({ status: 'succeeded', assets_uploaded: 3 });
  const paths = pathsIn(await written(first));

  await replace('front', 'another front');
  await replace('manual', 'another manual');
  const second = await publish();
  expect(await latestOf(target)).toMatchObject({ status: 'succeeded', assets_uploaded: 3 });

  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 30 * 86_400_000);
  const purge = () =>
    createRetiredRenditionsJob(db, storage).handler({
      signal: new AbortController().signal
    } as never);
  await purge();
  vi.restoreAllMocks();
  expect(files.has('assets/manual-key')).toBe(true);

  // The receiver lost all it had
  await rm(join(root, target.name, 'assets'), { recursive: true });
  await db.deliveries.deleteAssetFiles(target.id);
  const preview = await post<ReleaseRollback>(`${releases}/${second.id}/rollback/preview`, {
    selection: {}
  });
  await post(`${releases}/${second.id}/rollback`, {
    selection: {},
    fingerprint: preview.fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Wrong pictures'
  });
  await runJobs(10);
  const back = await latestOf(target);
  expect(back).toMatchObject({ status: 'succeeded', assets_uploaded: 3 });
  expect(pathsIn(await written(back))).toEqual(paths);
  expect(await deliver(target, { upload_assets: true })).toMatchObject({ assets_uploaded: 3 });
});

it('removes replaced files that no target or release needs', async () => {
  await replace('manual', 'deleted at once');
  expect(files.has('assets/manual-key')).toBe(false);
  await newTarget('unused');
  const { file_key } = (await db.assets.getAsset('default', 'manual'))!;
  await replace('manual', 'kept for a while');
  expect(files.has(`assets/${file_key}`)).toBe(true);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 30 * 86_400_000);
  await createRetiredRenditionsJob(db, storage).handler({
    signal: new AbortController().signal
  } as never);
  expect(files.has(`assets/${file_key}`)).toBe(false);
});

it('takes the setting only where files can be uploaded', async () => {
  const created = (more: Record<string, unknown>) =>
    call('POST', deliveries, { name: 'x', ...uploads, ...more });
  expect((await created({ method: 'file' })).status).toBe(400);
  expect((await created({ format: 'google_xml' })).status).toBe(400);
  for (const assets_folder of ['../up', '/root', 'a/../b', '']) {
    expect((await created({ assets_folder })).status).toBe(400);
  }
  const target = await newTarget('nested', { assets_folder: ' img / web/' });
  expect(target.assets_folder).toBe('img/web');
  await written(await deliver(target));
  expect(await namesIn('nested', 'img', 'web')).toHaveLength(5);
  const stored = (await db.deliveries.getTargetById(target.id))!;
  const links = { ...stored, assets: 'links' as const };
  expect(layoutOf(links)).toBe(layoutOf({ ...links, assets_folder: 'other' }));
  expect(layoutOf(stored)).not.toBe(layoutOf({ ...stored, assets_folder: 'other' }));
  // What cannot be uploaded there is linked to
  expect(
    await json(call('PATCH', `${deliveries}/${target.id}`, { method: 'file', config: {} }))
  ).toMatchObject({ assets: 'links' });
});

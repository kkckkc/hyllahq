import type { DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { PublicationOptions } from '../../api-types/src/releasesContract';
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
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { renditionSpec } from '@hyllahq/server/domain/assets/resolveChannelAssets';
import { resolveRecordAssets } from '@hyllahq/server/domain/channels/exportAssets';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createRetiredRenditionsJob } from '@hyllahq/server/domain/assets/retiredRenditions';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  AI_ENCRYPTION_KEY: 'k'.repeat(32),
  PUBLIC_APP_URL: 'https://pim.example'
});
const base = '/workspaces/default';
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let a: string;
let b: string;
/** What each webhook got, latest last. */
let received: Map<string, string[]>;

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

const runJobs = async (passes = 10) => {
  const senders: typeof defaultSenders = {
    ...defaultSenders,
    http: async ({ config: { url = '' }, file }) => {
      received.set(url, [...(received.get(url) ?? []), file.bytes.toString()]);
    }
  };
  const deliveries = createDeliveryJob(db, config, senders);
  const server = createJobServer({
    db,
    definitions: [createReleaseJob(db), deliveries, createPublicationJob(db, config)],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'releases-worker',
    name: 'Releases worker',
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

const urlOf = (name: string) => `https://example.com/${name}`;

const newTarget = (channel: string, name: string, more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${base}/channels/${channel}/deliveries`, {
    name,
    method: 'http',
    config: { url: urlOf(name) },
    secret: 'delivery-signing-secret',
    follows: 'releases',
    ...more
  });

const setValue = (id: string, attribute: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/*/*/*`, { value }));

const setTitle = (id: string, value: string) => setValue(id, title, value);

const newProduct = async (name: string) => {
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  await setTitle(id, name);
  return id;
};

const releases = `${base}/releases`;
const releaseOf = (id: string) => json<WorkspaceRelease>(call('GET', `${releases}/${id}`));

const optionsFor = (
  targets: DeliveryTarget[],
  more: Partial<PublicationOptions> = {}
): Partial<PublicationOptions> => ({
  timing: { mode: 'now' },
  targets: targets.map(target => target.id),
  ...more
});

const plan = async (
  targets: DeliveryTarget[],
  ids: string[],
  more: Partial<PublicationOptions> = {}
) => {
  const { id } = await post<WorkspaceRelease>(releases, {
    name: 'Launch',
    selection: { entity_type_id: typeId, ids },
    options: optionsFor(targets, more)
  });
  await runJobs(3);
  return releaseOf(id);
};

const act = async (
  { id, revision }: WorkspaceRelease,
  command: 'confirm' | 'approve' | 'retry',
  more: Record<string, unknown> = {}
) => {
  await post(`${releases}/${id}/${command}`, { revision, ...more });
  await runJobs();
  return releaseOf(id);
};

const publish = async (...planned: Parameters<typeof plan>) =>
  act(await plan(...planned), 'confirm');

const latest = (name: string) => received.get(urlOf(name))?.at(-1);

const signIn = async (username: string) => {
  const session = await call('POST', '/auth/login', { username, password: 'correct horse' });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

beforeEach(async () => {
  received = new Map();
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

afterEach(() => db.core.close());

const preview = ({ id }: { id: string }, selection: Record<string, unknown> = {}) =>
  post<ReleaseRollback>(`${releases}/${id}/rollback/preview`, { selection });

const request = (
  { id }: { id: string },
  { fingerprint }: ReleaseRollback,
  more: Record<string, unknown> = {}
) =>
  call('POST', `${releases}/${id}/rollback`, {
    selection: {},
    fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Wrong titles',
    ...more
  });

const rollBack = async (source: { id: string }, selection: Record<string, unknown> = {}) => {
  const made = await json<WorkspaceRelease>(
    request(source, await preview(source, selection), { selection })
  );
  await runJobs();
  return releaseOf(made.id);
};

type Sent = { id: string; role: string; order: number; alt?: string; renditions?: unknown[] };
type Row = { entity_id: string; values: Record<string, unknown>; assets?: Sent[] };
type Changes = { type: string; operations: { entity_id: string; record: Row }[] };

/** An image that the channel `web` has public links to, by the key of its rendition. */
const newImage = async (id: string, fileKey: string | null, more = {}) => {
  const at = new Date();
  await db.assets.createAsset({
    id,
    workspace_id: 'default',
    kind: 'image',
    name: `${id}.jpg`,
    content_type: 'image/jpeg',
    size: 10,
    sha256: 'a'.repeat(64),
    file_key: `original-${id}`,
    width: 1,
    height: 1,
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
    updated_at: at,
    ...more
  });
  if (fileKey !== null) await render(id, fileKey);
};

const rendition = (code: string) => ({
  code,
  format: 'jpg' as const,
  max_width: 80,
  max_height: 80,
  fit: 'inside' as const,
  quality: 80
});

/** Has the image rendered again, as the job does, which leaves nothing in the change feed. */
const render = async (id: string, fileKey: string) => {
  const long = new Date(Date.now() - 30 * 86_400_000);
  const made = await db.assetDelivery.listRenditions('default', { assetIds: [id] });
  for (const code of ['feed', 'thumb']) {
    const before = made.find(row => row.rendition_code === code);
    if (before !== undefined) await db.assetDelivery.retireRendition(before, long);
    await db.assetDelivery.upsertRendition({
      workspace_id: 'default',
      asset_id: id,
      channel_code: 'web',
      rendition_code: code,
      file_key: code === 'feed' ? fileKey : `${fileKey}-e`,
      content_type: 'image/jpeg',
      width: 8,
      height: 6,
      size: 10,
      source_sha256: 'a'.repeat(64),
      spec: renditionSpec(rendition(code)),
      created_at: long
    });
  }
};

const urlTo = (key: string) => `https://pim.example/api/public/images/default/${key}.jpg`;
const renditionsOf = (key: string) => [
  { code: 'feed', url: urlTo(key), width: 8, height: 6 },
  { code: 'thumb', url: urlTo(`${key}-e`), width: 8, height: 6 }
];

const deliver = async (target: DeliveryTarget) => {
  received.delete(urlOf(target.name));
  await post(`${base}/channels/web/deliveries/${target.id}/run`, {});
  await runJobs(3);
  return latest(target.name);
};
const rowsOf = async (target: DeliveryTarget) => JSON.parse((await deliver(target))!) as Row[];
const changed = async (target: DeliveryTarget) => {
  const file = await deliver(target);
  return file === undefined ? [] : (JSON.parse(file) as Changes).operations;
};

const link = async (entity: string, asset: string, role: string) => {
  await post(`${base}/entities/${entity}/assets`, { asset_id: asset, role });
  const links = await db.assetLinks.listLinks('default', [entity]);
  return links.find(row => row.asset_id === asset && row.role_code === role)!.id;
};
const setAlt = (linkId: string, text: string, locale = 'en') =>
  json(call('PUT', `${base}/entities/${a}/assets/${linkId}/alt/${locale}`, { text }));

const live = { follows: 'live', locale: 'en', assets: 'links' };
const changes = { ...live, send: 'changes' };
let front: string;

beforeEach(async () => {
  await json(
    call('PUT', `${base}/channels/web/assets`, {
      renditions: [rendition('feed'), rendition('thumb')],
      video: 'file',
      document: 'file',
      rules: [],
      public_images: true
    })
  );
  await newImage('front', 'aa');
  await newImage('side', 'bb');
  await newImage('back', 'cc');
  await newImage('manual', null, { kind: 'document' });
  front = await link(a, 'front', 'main');
});

it('lists the assets of each record in JSON and CSV', async () => {
  const side = await link(a, 'side', 'gallery');
  await link(a, 'back', 'gallery');
  await link(a, 'manual', 'care_instructions');
  await setAlt(front, 'Oak chair');
  await json(call('PUT', `${base}/assets/back/alt/en`, { text: 'The back' }));
  const image = (id: string, role: string, order: number, key: string) => ({
    id,
    kind: 'image',
    role,
    order,
    name: `${id}.jpg`,
    renditions: renditionsOf(key)
  });
  const rows = await rowsOf(await newTarget('web', 'json', live));
  expect(rows.find(row => row.entity_id === a)!.assets).toEqual([
    { ...image('front', 'main', 1, 'aa'), alt: 'Oak chair' },
    image('side', 'gallery', 1, 'bb'),
    { ...image('back', 'gallery', 2, 'cc'), alt: 'The back' },
    { id: 'manual', kind: 'document', role: 'care_instructions', order: 1, name: 'manual.jpg' }
  ]);
  expect(rows.find(row => row.entity_id === b)!.assets).toEqual([]);

  const csv = await deliver(await newTarget('web', 'csv', { ...live, format: 'csv' }));
  expect(csv).toContain(
    'asset_care_instructions,asset_gallery,asset_gallery_alt,asset_main,asset_main_alt'
  );
  expect(csv).toContain(
    `manual.jpg,${urlTo('bb')} | ${urlTo('cc')}," | The back",${urlTo('aa')},Oak chair`
  );

  // Held back: limited to another channel, without rights, and not rendered from its file yet
  await json(call('PUT', `${base}/entities/${a}/assets/${side}/channels`, { channels: ['app'] }));
  await db.assets.updateAsset({
    ...(await db.assets.getAsset('default', 'back'))!,
    expires_at: '2020-01-01'
  });
  await db.assets.updateAsset({
    ...(await db.assets.getAsset('default', 'front'))!,
    sha256: 'b'.repeat(64)
  });
  const held = await rowsOf(await newTarget('web', 'held', live));
  expect(held.find(row => row.entity_id === a)!.assets!.map(({ id }) => id)).toEqual(['manual']);
});

it('sends what it did before to targets that do not ask for assets', async () => {
  const silent = { follows: 'live', locale: 'en' };
  const target = await newTarget('web', 'silent', silent);
  expect(target.assets).toBe('none');
  const feed = await newTarget('web', 'feed', {
    ...silent,
    format: 'google_xml',
    output_template: [
      { name: 'title', source: { type: 'field', field: title } },
      ...Object.entries({
        description: 'x',
        link: 'https://shop.example/x',
        availability: 'in_stock',
        price: '1.00 USD'
      }).map(([name, value]) => ({ name, source: { type: 'text', value } }))
    ]
  });
  const before = [await deliver(target), await deliver(feed)];
  await newTarget('web', 'asks', live);
  expect([await deliver(target), await deliver(feed)]).toEqual(before);
  expect(before[0]).not.toContain('assets');
  for (const { row } of await db.listings.listed(feed.id)) expect(row).not.toHaveProperty('assets');

  const change = (id: string, body: unknown) =>
    call('PATCH', `${base}/channels/web/deliveries/${id}`, body);
  expect((await change(feed.id, { assets: 'links' })).status).toBe(400);
  const column = (more: object) => ({
    output_template: [{ name: 'title', source: { type: 'assets', ...more } }]
  });
  expect((await change(feed.id, column({}))).status).toBe(400);
  expect((await change(target.id, column({ rendition: 'thumb' }))).status).toBe(400);
  expect((await change(target.id, column({ part: 'url', rendition: 'thumb' }))).status).toBe(200);
});

it('sends a record again when its assets change, and only where that is sent', async () => {
  const side = await link(a, 'side', 'gallery');
  const back = await link(a, 'back', 'gallery');
  const all = await newTarget('web', 'all', changes);
  const main = await newTarget('web', 'main', {
    ...changes,
    assets: 'none',
    output_template: [
      { name: 'photo', source: { type: 'assets', role: 'main', first: true, part: 'url' } }
    ]
  });
  await deliver(all);
  expect(JSON.parse((await deliver(main))!).operations).toContainEqual({
    operation: 'upsert',
    entity_id: a,
    record: { photo: urlTo('aa') }
  });
  const idsNow = async () => {
    const operations = await changed(all);
    expect(operations.map(({ entity_id }) => entity_id)).toEqual([a]);
    // And nothing more after that
    expect(await changed(all)).toEqual([]);
    return operations[0]!.record.assets!;
  };
  expect(await changed(all)).toEqual([]);

  await json(
    call('PUT', `${base}/entities/${a}/asset-order`, { role: 'gallery', links: [back, side] })
  );
  expect((await idsNow()).map(({ id }) => id)).toEqual(['front', 'back', 'side']);
  await setAlt(front, 'Oak chair');
  expect((await idsNow())[0]!.alt).toBe('Oak chair');
  await json(call('PUT', `${base}/assets/side/alt/en`, { text: 'The side' }));
  expect((await idsNow())[2]!.alt).toBe('The side');
  await json(call('DELETE', `${base}/entities/${a}/assets/${back}`));
  expect((await idsNow()).map(({ id }) => id)).toEqual(['front', 'side']);
  await db.assets.updateAsset({
    ...(await db.assets.getAsset('default', 'side'))!,
    expires_at: '2020-01-01'
  });
  expect((await idsNow()).map(({ id }) => id)).toEqual(['front']);
  expect(await changed(main)).toEqual([]);

  await render('front', 'dd');
  expect((await idsNow())[0]!.renditions).toEqual(renditionsOf('dd'));
  expect(await changed(main)).toMatchObject([{ entity_id: a, record: { photo: urlTo('dd') } }]);
});

it('sends a record that had no assets once an image of it is rendered', async () => {
  await newImage('late', null);
  await link(b, 'late', 'main');
  const target = await newTarget('web', 'late', changes);
  const first = JSON.parse((await deliver(target))!) as Changes;
  expect(first.operations.find(({ entity_id }) => entity_id === b)!.record.assets).toEqual([]);
  await render('late', 'ee');
  expect(await changed(target)).toMatchObject([
    { entity_id: b, record: { assets: [{ id: 'late', renditions: renditionsOf('ee') }] } }
  ]);
});

it('sends everything again when the setting changes', async () => {
  const target = await newTarget('web', 'set', { ...changes, assets: 'none' });
  await deliver(target);
  await json(call('PATCH', `${base}/channels/web/deliveries/${target.id}`, { assets: 'links' }));
  expect(JSON.parse((await deliver(target))!)).toMatchObject({ type: 'full' });
});

it('releases and rolls back assets as they were captured, with URLs that keep working', async () => {
  const target = await newTarget('web', 'released', { rollback: 'empty', assets: 'links' });
  const plain = await newTarget('web', 'plain', { rollback: 'empty' });
  const assetsIn = () => {
    const file = JSON.parse(latest('released')!) as Row[] | { operations: Row[] };
    return (Array.isArray(file) ? file : file.operations).find(row => row.entity_id === a)!.assets;
  };
  await publish([target, plain], [a]);
  expect(assetsIn()).toMatchObject([{ id: 'front', renditions: renditionsOf('aa') }]);
  expect(latest('plain')).not.toContain('assets');

  await render('front', 'bc');
  await link(a, 'side', 'gallery');
  received.delete(urlOf('plain'));
  const second = await publish([target, plain], [a], { send: 'changes' });
  expect(assetsIn()).toMatchObject([
    { id: 'front', renditions: renditionsOf('bc') },
    { id: 'side' }
  ]);
  expect(latest('plain')).toBeUndefined();

  const storage = { delete: async () => undefined };
  await createRetiredRenditionsJob(
    db,
    storage as unknown as Parameters<typeof createRetiredRenditionsJob>[1]
  ).handler({ signal: new AbortController().signal } as never);
  for (const key of ['aa', 'aa-e']) {
    expect(await db.assetDelivery.getRenditionByFile('default', key)).not.toBeNull();
  }
  await rollBack(second);
  expect(assetsIn()).toMatchObject([{ id: 'front', renditions: renditionsOf('aa') }]);
  expect(assetsIn()).toHaveLength(1);
});

it('lists what variants inherit, apart from what they hide', async () => {
  const at = new Date();
  const variant = async (id: string) => {
    await db.entities.createEntity({
      ...(await db.entities.getEntity('default', a))!,
      id,
      parent_id: a,
      created_at: at,
      updated_at: at
    });
    return id;
  };
  const [red, blue] = [await variant('red'), await variant('blue')];
  const side = await link(a, 'side', 'gallery');
  await link(red, 'back', 'main');
  await json(call('PUT', `${base}/entities/${blue}/assets/${side}/hidden`));
  const channel = (await db.locales.getChannel('default', 'web'))!;
  const found = await resolveRecordAssets(db, { channel, locale: 'en' }, [red, blue]);
  const idsOf = (id: string) => found.get(id)!.map(asset => `${asset.role} ${asset.id}`);
  expect(idsOf(red)).toEqual(['main back', 'gallery side']);
  expect(idsOf(blue)).toEqual(['main front']);
});

it('takes alt text only from languages within reach', async () => {
  await json(call('PATCH', `${base}/locales/sv`, { fallback_code: 'en' }));
  await setAlt(front, 'Oak chair');
  const channel = (await db.locales.getChannel('default', 'web'))!;
  const altFor = async (locales?: string[]) => {
    const scope = locales && { locales };
    const access = { grants: [{ capabilities: ['data.view' as const], ...(scope && { scope }) }] };
    const found = await resolveRecordAssets(db, { channel, locale: 'sv' }, [a], access as never);
    return found.get(a)![0]!.alt;
  };
  expect(await altFor()).toBe('Oak chair');
  expect(await altFor(['sv'])).toBeUndefined();
  expect(await altFor(['sv', 'en'])).toBe('Oak chair');
});

it('looks up assets together, however many records have them', async () => {
  const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => newProduct(`Part ${i}`)));
  for (const id of ids) await link(id, 'side', 'gallery');
  const channel = (await db.locales.getChannel('default', 'web'))!;
  const readsFor = async (records: string[]) => {
    let reads = 0;
    const counted = <T extends object>(repository: T) =>
      new Proxy(repository, {
        get: (target, property) => {
          const member = Reflect.get(target, property) as unknown;
          if (typeof member !== 'function') return member;
          return (...args: unknown[]) => {
            reads++;
            return member.apply(target, args) as unknown;
          };
        }
      });
    const counting = {
      ...db,
      assets: counted(db.assets),
      assetLinks: counted(db.assetLinks),
      assetDelivery: counted(db.assetDelivery),
      entities: counted(db.entities),
      catalogs: counted(db.catalogs),
      locales: counted(db.locales)
    };
    const access = { grants: [{ capabilities: ['data.view'], scope: { locales: ['en'] } }] };
    const found = await resolveRecordAssets(
      counting,
      { channel, locale: 'en' },
      records,
      access as never
    );
    expect([...found.values()].every(assets => assets.length === 1)).toBe(true);
    return reads;
  };
  expect(await readsFor(ids)).toBe(await readsFor(ids.slice(0, 1)));
});

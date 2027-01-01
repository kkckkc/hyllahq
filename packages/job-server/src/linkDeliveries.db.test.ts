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
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { exportChannel } from '@hyllahq/server/domain/channels/channelExport';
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
const colors = (label: string) => ({ options: [{ code: 'dark_red', label }] });
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let a: string;
let b: string;
/** What each webhook got, latest last. */
let received: Map<string, string[]>;
let sku: string;
let parts: string;
let image: string;
let color: string;
let stock: string;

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
    definitions: [
      createReleaseJob(db),
      deliveries,
      createPublicationJob(db, config),
      createFastPathJob(db, config, senders)
    ],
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
      base_group_ids: [group.id]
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
  sku = await newAttribute('sku');
  parts = await newAttribute('parts', 'entity_reference', {
    entity_types: ['product'],
    multiple: true
  });
  image = await newAttribute('image', 'asset_reference');
  color = await newAttribute('color', 'select', colors('Dark red'));
  stock = await newAttribute('stock', 'number');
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

type Row = { entity_id: string; values: Record<string, unknown> };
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

/** Has the image rendered again, as the job does, which leaves nothing in the change feed. */
const render = async (id: string, fileKey: string) => {
  const [before] = await db.assetDelivery.listRenditions('default', { assetIds: [id] });
  const long = new Date(Date.now() - 30 * 86_400_000);
  if (before !== undefined) await db.assetDelivery.retireRendition(before, long);
  await db.assetDelivery.upsertRendition({
    workspace_id: 'default',
    asset_id: id,
    channel_code: 'web',
    rendition_code: 'feed',
    file_key: fileKey,
    content_type: 'image/jpeg',
    width: 1,
    height: 1,
    size: 10,
    source_sha256: 'a'.repeat(64),
    spec: '{}',
    created_at: long
  });
};

const linkToImages = (public_images: boolean) =>
  json(
    call('PUT', `${base}/channels/web/assets`, {
      renditions: [
        { code: 'feed', format: 'jpg', max_width: 80, max_height: 80, fit: 'inside', quality: 80 }
      ],
      video: 'file',
      document: 'file',
      rules: [],
      public_images
    })
  );

const imageUrl = (key: string) => `https://pim.example/api/public/images/default/${key}.jpg`;

const deliver = async (target: DeliveryTarget) => {
  received.delete(urlOf(target.name));
  await post(`${base}/channels/web/deliveries/${target.id}/run`, {});
  await runJobs(3);
  return latest(target.name);
};
const changed = async (target: DeliveryTarget) => {
  const file = await deliver(target);
  return file === undefined ? [] : (JSON.parse(file) as Changes).operations;
};

const live = { follows: 'live' };

const relabel = (label: string) =>
  json(call('PATCH', `${base}/attributes/${color}`, { config: colors(label) }));

beforeEach(async () => {
  await linkToImages(true);
  await json(
    call('PATCH', `${base}/channels/web`, {
      attribute_mappings: [{ attribute_id: image, target_field: 'photo' }]
    })
  );
  await newImage('front', 'aa');
  await db.entities.setPrimaryIdentifier('default', typeId, {
    kind: 'attribute',
    attribute_id: sku
  });
  await setValue(b, sku, 'T1');
  await setValue(a, parts, [b]);
  await setValue(a, image, 'front');
});

it('sends names and URLs in JSON, CSV and the export of the channel', async () => {
  await newImage('manual', null, { kind: 'document' });
  await setValue(b, image, 'manual');
  const values = {
    title: 'Chair',
    parts: [{ id: b, name: 'Table', identifier: 'T1' }],
    photo: { id: 'front', url: imageUrl('aa') }
  };
  const rows = JSON.parse((await deliver(await newTarget('web', 'json', live)))!) as Row[];
  expect(rows.find(row => row.entity_id === a)!.values).toEqual(values);
  expect(rows.find(row => row.entity_id === b)!.values['photo']).toEqual({ id: 'manual' });
  expect(rows[0]).not.toHaveProperty('links');

  const exported = await json<Row[]>(call('GET', `${base}/channels/web/export`));
  expect(exported.find(row => row.entity_id === a)!.values).toEqual(values);

  const csv = await deliver(await newTarget('web', 'csv', { ...live, format: 'csv' }));
  expect(csv).toContain(`Table,${imageUrl('aa')},,Chair`);
  expect(csv).toContain(',manual,T1,Table');

  // Without signing in
  const open = async (key: string) =>
    (await app.request(new URL(imageUrl(key)).pathname, { method: 'HEAD' })).status;
  expect(await open('aa')).toBe(200);
  await linkToImages(false);
  expect(await open('aa')).toBe(404);
  const without = JSON.parse((await deliver(await newTarget('web', 'later', live)))!) as Row[];
  expect(without.find(row => row.entity_id === a)!.values['photo']).toEqual({ id: 'front' });
});

it('sends the same feed as before', async () => {
  const field = (name: string, id: string) => ({ name, source: { type: 'field', field: id } });
  const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  const target = await newTarget('web', 'google', {
    ...live,
    format: 'google_xml',
    output_template: [
      field('title', title),
      field('mpn', 'photo'),
      text('description', 'x'),
      text('link', 'https://shop.example/x'),
      text('image_link', 'https://shop.example/x.jpg'),
      text('availability', 'in_stock'),
      text('price', '1.00 USD')
    ]
  });
  expect(await deliver(target)).toContain('<g:mpn>front</g:mpn>');
  const [listing] = await db.listings.listed(target.id);
  expect(listing!.row).not.toHaveProperty('links');
  const refused = await call('PATCH', `${base}/channels/web/deliveries/${target.id}`, {
    output_template: [{ name: 'title', source: { type: 'field', field: 'photo', part: 'id' } }]
  });
  expect(refused.status).toBe(400);
});

it('sends records again when a name or URL they link to changes, where that is sent', async () => {
  const all = await newTarget('web', 'all', { ...live, send: 'changes' });
  const urls = await newTarget('web', 'urls', {
    ...live,
    send: 'changes',
    output_template: [{ name: 'src', source: { type: 'field', field: 'photo', part: 'url' } }]
  });
  await deliver(all);
  await deliver(urls);
  expect(await changed(all)).toEqual([]);

  await setTitle(b, 'Desk');
  const renamed = await changed(all);
  expect(renamed.map(({ entity_id }) => entity_id).toSorted()).toEqual([a, b].toSorted());
  expect(renamed.find(({ entity_id }) => entity_id === a)!.record.values['parts']).toEqual([
    { id: b, name: 'Desk', identifier: 'T1' }
  ]);
  expect(await changed(urls)).toEqual([]);

  await render('front', 'bb');
  expect(await changed(all)).toMatchObject([
    { entity_id: a, record: { values: { photo: { url: imageUrl('bb') } } } }
  ]);
  expect(await changed(urls)).toMatchObject([{ entity_id: a, record: { src: imageUrl('bb') } }]);
  expect(await changed(all)).toEqual([]);
  expect(await changed(urls)).toEqual([]);
});

it('updates a link among the price and stock', async () => {
  const target = await newTarget('web', 'fast', {
    ...live,
    fast_path: { fields: ['photo'], key_fields: [] }
  });
  await deliver(target);
  const update = async () => {
    received.delete(urlOf('fast'));
    const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
    await triggerSchedule(db, schedule!.id);
    await runJobs(3);
    const file = latest('fast');
    return file === undefined ? [] : (JSON.parse(file) as { operations: unknown[] }).operations;
  };
  expect(await update()).toEqual([]);
  await render('front', 'bb');
  expect(await update()).toEqual([
    {
      operation: 'update',
      entity_id: a,
      values: { photo: { id: 'front', url: imageUrl('bb') } }
    }
  ]);
  expect(await update()).toEqual([]);
});

it('releases and rolls back links as they were captured, with URLs that keep working', async () => {
  const target = await newTarget('web', 'released', { rollback: 'empty' });
  const valuesOf = () => {
    const file = JSON.parse(latest('released')!) as Row[] | { operations: Row[] };
    const rows = Array.isArray(file) ? file : file.operations;
    return rows.find(row => row.entity_id === a)!.values;
  };
  const first = {
    parts: [{ id: b, name: 'Table', identifier: 'T1' }],
    photo: { id: 'front', url: imageUrl('aa') }
  };
  await publish([target], [a]);
  expect(valuesOf()).toMatchObject(first);

  await setTitle(b, 'Desk');
  await render('front', 'bb');
  const second = await publish([target], [a], { send: 'changes' });
  expect(valuesOf()).toMatchObject({
    parts: [{ id: b, name: 'Desk', identifier: 'T1' }],
    photo: { id: 'front', url: imageUrl('bb') }
  });

  const storage = { delete: async () => undefined };
  await createRetiredRenditionsJob(
    db,
    storage as unknown as Parameters<typeof createRetiredRenditionsJob>[1]
  ).handler({ signal: new AbortController().signal } as never);
  expect(await db.assetDelivery.getRenditionByFile('default', 'aa')).not.toBeNull();
  await rollBack(second);
  expect(valuesOf()).toMatchObject(first);
});

it('keeps what a waiting release froze', async () => {
  const target = await newTarget('web', 'waiting');
  await setValue(a, color, 'dark_red');
  const planned = await plan([target], [a], {
    timing: { mode: 'scheduled', at: new Date(Date.now() + 3_600_000).toISOString() } as never
  });
  const { id } = planned.channels[0]!;
  await post(`${releases}/${planned.id}/confirm`, { revision: planned.revision });
  await runJobs(3);
  await setTitle(b, 'Desk');
  await render('front', 'bb');
  await relabel('Wine');
  const snapshot = JSON.parse((await db.releases.readSnapshot('default', 'web', '', id))!) as {
    links: unknown;
    texts: unknown;
  }[];
  // For a layout that is given a template before it is sent
  expect(snapshot[0]!.texts).toEqual({ [color]: 'Dark red' });
  expect(snapshot[0]!.links).toMatchObject({
    [parts]: [{ id: b, name: 'Table', identifier: 'T1' }],
    photo: { id: 'front', url: '/api/public/images/default/aa.jpg' }
  });
});

it('names records in the language of the target and says nothing of those out of reach', async () => {
  await post(`${base}/catalogs`, { code: 'shop', label: 'Shop' });
  await post(`${base}/entities/${a}/catalogs`, { catalog_code: 'shop' });
  const channel = (await db.locales.getChannel('default', 'web'))!;
  const linksOf = async (scope: { catalogs?: string[] }) => {
    const access = { grants: [{ capabilities: ['data.view' as const], scope }] };
    const rows = await exportChannel(db, channel, '', access as never, [a], { links: true });
    return rows[0]!.links![parts];
  };
  expect(await linksOf({})).toEqual([{ id: b, name: 'Table', identifier: 'T1' }]);
  expect(await linksOf({ catalogs: ['shop'] })).toEqual([{ id: b, hidden: true }]);

  const target = await newTarget('web', 'limited', live);
  const stored = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({
    ...stored,
    reach: [{ capabilities: ['data.view'], scope: { catalogs: ['shop'] } }]
  });
  const file = await deliver(target);
  expect(file).toContain('Chair');
  expect(file).not.toContain(b);
});

it('looks up links together, however many records have them', async () => {
  const channel = (await db.locales.getChannel('default', 'web'))!;
  const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => newProduct(`Part ${i}`)));
  for (const id of ids)
    await setValue(
      id,
      parts,
      ids.filter(other => other !== id)
    );
  let reads = 0;
  const entities = new Proxy(db.entities, {
    get: (repository, property) => {
      const member = Reflect.get(repository, property) as unknown;
      if (typeof member !== 'function') return member;
      if (property === 'entityTitles') reads++;
      return member.bind(repository);
    }
  });
  const access = { grants: [{ capabilities: ['data.view' as const] }] };
  const rows = await exportChannel({ ...db, entities }, channel, '', access as never, ids, {
    links: true
  });
  expect(rows).toHaveLength(12);
  expect(rows[0]!.links![parts]).toHaveLength(11);
  expect(reads).toBe(1);
});

const templated = (template: string, name = 'text') => ({
  name,
  source: { type: 'template', template }
});
const edit = (target: DeliveryTarget, change: Record<string, unknown>) =>
  call('PATCH', `${base}/channels/web/deliveries/${target.id}`, change);

it('sends records again when something that a template inserts changes', async () => {
  await setValue(a, color, 'dark_red');
  const target = await newTarget('web', 'texts', {
    ...live,
    send: 'changes',
    // No record has the other value of the optional part, which is no reason to miss the link
    output_template: [templated(`{"${title}"} {"${color}"}[ {"${stock}"} {photo}][ {"${parts}"}]`)]
  });
  await deliver(target);
  const texts = async () =>
    (await changed(target)).map(({ entity_id, record }) => [
      entity_id,
      (record as unknown as { text: string }).text
    ]);
  expect(await texts()).toEqual([]);

  await relabel('Wine');
  expect(await texts()).toEqual([[a, 'Chair Wine Table']]);
  await setTitle(b, 'Desk');
  expect((await texts()).toSorted()).toEqual(
    [
      [a, 'Chair Wine Desk'],
      [b, 'Desk']
    ].toSorted()
  );
  await setValue(a, sku, 'C1');
  expect(await texts()).toEqual([]);

  // The same field by another name is no change
  await json(
    call('PATCH', `${base}/channels/web`, {
      attribute_mappings: [
        { attribute_id: image, target_field: 'photo' },
        { attribute_id: color, target_field: 'Main color' }
      ]
    })
  );
  const [saved] = await json<DeliveryTarget[]>(call('GET', `${base}/channels/web/deliveries`));
  expect(saved!.output_template![0]!.source).toMatchObject({
    template: expect.stringContaining('{"Main color"}')
  });
  expect(await texts()).toEqual([]);
});

it('fills the templates of a feed, with the name and URL of links', async () => {
  const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  const target = await newTarget('web', 'feed', {
    ...live,
    format: 'google_xml',
    output_template: [
      templated(`{"${title}"}[ with {"${parts}"}]`, 'title'),
      templated('{photo}', 'image_link'),
      text('description', 'x'),
      text('link', 'https://shop.example/x'),
      text('availability', 'in_stock'),
      text('price', '1.00 USD')
    ]
  });
  const feed = await deliver(target);
  expect(feed).toContain('Chair with Table');
  expect(feed).toContain(imageUrl('aa'));
  // It has no image, so it is held back
  expect(feed).not.toContain(b);
});

it('updates a template that reads the stock, as the next full delivery would', async () => {
  await setValue(a, stock, 1);
  const target = await newTarget('web', 'quick', {
    ...live,
    output_template: [templated(`{"${title}"}: {"${stock}"}`)],
    fast_path: { fields: [stock], key_fields: [] }
  });
  await deliver(target);
  await setTitle(a, 'Stool');
  await setValue(a, stock, 2);
  received.delete(urlOf('quick'));
  const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  await runJobs(3);
  // The title goes with a full delivery, as what the target holds of it is known by that
  expect(JSON.parse(latest('quick')!)).toMatchObject({
    operations: [{ entity_id: a, values: { text: 'Chair: 2' } }]
  });
  expect(JSON.parse((await deliver(target))!)).toContainEqual({ text: 'Stool: 2' });
  expect(await deliver(target)).toContain('Stool: 2');
});

it('releases and rolls back templates with the texts as they were captured', async () => {
  await setValue(a, color, 'dark_red');
  const target = await newTarget('web', 'frozen', {
    rollback: 'empty',
    output_template: [templated(`{"${title}"} {"${color}"}`)]
  });
  await publish([target], [a]);
  expect(JSON.parse(latest('frozen')!)).toEqual([{ text: 'Chair Dark red' }]);

  await relabel('Wine');
  const second = await publish([target], [a], { send: 'changes' });
  expect(JSON.parse(latest('frozen')!)).toEqual([{ text: 'Chair Wine' }]);
  await rollBack(second);
  expect(JSON.parse(latest('frozen')!)).toMatchObject({
    operations: [{ operation: 'restore', values: { text: 'Chair Dark red' } }]
  });
});

it('previews templates, and refuses those that cannot be read', async () => {
  await setValue(a, color, 'dark_red');
  const preview = (template: string, more = {}) =>
    call('POST', `${base}/channels/web/column-preview`, { template, ...more });
  const samples = await json<{ entity_id: string; value: unknown; size: number }[]>(
    preview(`{"${color}"}[ {photo}]`, { limit: { max: 4, unit: 'characters' } })
  );
  expect(samples).toMatchObject([
    { entity_id: a, value: 'Dark', size: `Dark red ${imageUrl('aa')}`.length },
    { entity_id: b, value: null }
  ]);

  const target = await newTarget('web', 'refusing', live);
  const refusal = async (change: Record<string, unknown>) => {
    const response = await edit(target, change);
    return [response.status, ((await response.json()) as { message?: string }).message];
  };
  expect((await preview('{a')).status).toBe(400);
  expect(await refusal({ output_template: [templated('Hi {photo')] })).toEqual([
    400,
    'The template of text is not valid: A { is not closed (at character 4)'
  ]);
  expect(await refusal({ output_template: [templated(`{"${title}"[0]}`)] })).toEqual([
    400,
    expect.stringContaining('does not hold several values')
  ]);
  const rule = { field: 'text', of: 'column', required: true };
  expect((await refusal({ validation_rules: [rule] }))[0]).toBe(400);
  const fine = { output_template: [templated('{gone}')], validation_rules: [rule] };
  expect((await refusal(fine))[0]).toBe(200);
  expect((await refusal({ fast_path: { fields: ['gone'], key_fields: ['photo'] } }))[1]).toContain(
    'photo is in the fast path but not in the layout'
  );
});

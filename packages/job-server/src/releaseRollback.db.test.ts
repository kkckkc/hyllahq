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
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createRetiredRenditionsJob } from '@hyllahq/server/domain/assets/retiredRenditions';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { DeliveryError } from '@hyllahq/server/domain/deliveries/deliveryErrors';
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
/** Where the webhooks of the tests refuse what they are sent. */
let refusing: Set<string>;
/** What each webhook got, latest last. */
let received: Map<string, string[]>;
let price: string;
let stock: string;
let size: string;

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

/** The status and the message a call is refused with. */
const refusal = async (response: Response | Promise<Response>) => {
  const resolved = await response;
  const { message } = (await resolved.json()) as { message?: string };
  return [resolved.status, message];
};

const runJobs = async (passes = 10) => {
  const deliveries = createDeliveryJob(db, config, {
    ...defaultSenders,
    http: async ({ config: { url = '' }, file }) => {
      if (refusing.has(url)) throw new DeliveryError('Refused', true);
      received.set(url, [...(received.get(url) ?? []), file.bytes.toString()]);
    }
  });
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

const edit = (target: DeliveryTarget, change: Record<string, unknown>) =>
  json(call('PATCH', `${base}/channels/${target.channel}/deliveries/${target.id}`, change));

const setValue = (id: string, attribute: string, value: string) =>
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

/** Has releases of more products than this signed off by the user `approver`. */
const requireSignOff = async (above: number) => {
  const role = await post<{ id: string }>(`${base}/roles`, {
    label: 'Approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  await json(
    call('PUT', `${base}/release-policy`, { policy: { role_id: role.id, above_products: above } })
  );
  const now = new Date();
  const approver = await db.auth.createUser({
    id: 'approver',
    username: 'approver',
    display_name: 'Approver',
    email: null,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_admin: false,
    is_active: true,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberRoles('default', approver.id, [role.id], now)
  );
};

beforeEach(async () => {
  refusing = new Set();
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
  const newAttribute = async (code: string) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  title = await newAttribute('title');
  price = await newAttribute('price');
  stock = await newAttribute('stock');
  size = await newAttribute('size');
  a = await newProduct('Chair');
  b = await newProduct('Table');
});

afterEach(() => db.core.close());

const statusOf = (release: WorkspaceRelease, target: DeliveryTarget) =>
  release.channels
    .flatMap(channel => channel.publication!.targets)
    .find(one => one.id === target.id)!.status;

const tracked = (channel: string, name: string, more: Record<string, unknown> = {}) =>
  newTarget(channel, name, { rollback: 'empty', ...more });

/** An OpenAI feed, with the price from a field and the rest the same for all. */
const newFeed = (channel: string, name: string, more: Record<string, unknown> = {}) => {
  const text = (column: string, value: string) => ({
    name: column,
    source: { type: 'text', value }
  });
  return newTarget(channel, name, {
    format: 'openai_jsonl',
    output_template: [
      { name: 'title', source: { type: 'field', field: title } },
      { name: 'price', source: { type: 'field', field: price } },
      text('description', 'A product'),
      text('url', 'https://shop.example/p'),
      text('image_url', 'https://shop.example/p.jpg'),
      text('brand', 'Acme'),
      text('seller_name', 'Acme Store'),
      text('availability', 'in_stock'),
      text('target_countries', 'US'),
      text('store_country', 'US')
    ],
    ...more
  });
};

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

type Operation = {
  operation: string;
  entity_id: string;
  values: Record<string, unknown> | null;
};

/** What the latest rollback file told a target to do, by title. */
const undone = (name: string) =>
  (JSON.parse(latest(name)!) as { operations: Operation[] }).operations
    .map(({ operation, values }) => [operation, values?.[title] ?? null])
    .sort((one, other) => String(one).localeCompare(String(other)));

/** The titles and prices in the latest feed. */
const feedOf = (name: string) =>
  latest(name)!
    .trim()
    .split('\n')
    .filter(line => line !== '')
    .map(line => JSON.parse(line) as { title: string; price: string })
    .map(item => [item.title, item.price])
    .sort((one, other) => String(one).localeCompare(String(other)));

const rowOf = async (target: DeliveryTarget, entity: string) =>
  (await db.listings.listed(target.id)).find(listing => listing.entity_id === entity);

/** Has the target hold other values of a record, as an update of price and stock leaves it. */
const update = async (target: DeliveryTarget, entity: string, field: string, value: string) => {
  const { row, ...listing } = (await rowOf(target, entity))!;
  await db.listings.record(
    'default',
    target.id,
    [{ ...listing, row: { ...row, values: { ...row.values, [field]: value } } }],
    listing.run_id,
    listing.release_id,
    new Date()
  );
};

it('goes back on all channels with one reason, one sign-off and one notice', async () => {
  const web = await tracked('web', 'web');
  const phone = await tracked('app', 'phone');
  await publish([web, phone], [a]);
  await setTitle(a, 'Wrong chair');
  const source = await publish([web, phone], [a, b]);
  for (const channel of ['web', 'app']) {
    await json(
      call('PUT', `${base}/channels/${channel}/releases/channel-watch/subscription`, {
        watching: true
      })
    );
  }
  await requireSignOff(1);

  const report = await preview(source);
  expect(report).toMatchObject({ blockers: 0, total: 4, approval: { label: 'Approver' } });
  expect(report.channels).toMatchObject([
    { channel: 'app', targets: [{ id: phone.id, restores: 1, unpublishes: 1, keeps: [] }] },
    { channel: 'web', targets: [{ id: web.id, restores: 1, unpublishes: 1, keeps: [] }] }
  ]);
  // One product on two channels counts once, and so needs no sign-off
  expect((await preview(source, { product_ids: [a] })).approval).toBeNull();

  const input = { request_key: crypto.randomUUID() };
  const waiting = await json<WorkspaceRelease>(request(source, report, input));
  expect(waiting).toMatchObject({
    state: 'waiting_approval',
    number: 3,
    products: 2,
    rollback: true,
    rollback_of: { id: source.id, number: 2, reason: 'Wrong titles' }
  });
  expect(waiting.channels).toHaveLength(2);
  expect((await json<WorkspaceRelease>(request(source, report, input))).id).toBe(waiting.id);
  expect((await request(source, report, { ...input, reason: 'Other' })).status).toBe(409);
  expect(await json<ReleaseRollback>(call('GET', `${releases}/${waiting.id}/rollback`))).toEqual({
    ...report,
    rows: expect.arrayContaining(report.rows)
  });

  await signIn('approver');
  const inbox = () =>
    json<{ items: { kind: string }[] }>(call('GET', `${base}/notifications`)).then(({ items }) =>
      items.map(item => item.kind)
    );
  expect(await inbox()).toEqual(['release.approval']);
  expect((await act(waiting, 'approve')).state).toBe('published');
  for (const name of ['web', 'phone']) {
    expect(undone(name)).toEqual([
      ['restore', 'Chair'],
      ['unpublish', null]
    ]);
  }
  await signIn('admin');
  expect(await inbox()).toEqual(['release.rollback']);
  expect((await json<WorkspaceRelease[]>(call('GET', releases)))[0]).toMatchObject({
    id: waiting.id,
    rollback_of: { number: 2, reason: 'Wrong titles' }
  });
  const rollback = await releaseOf(waiting.id);
  expect(
    await refusal(call('POST', `${releases}/${rollback.id}/rollback/preview`, { selection: {} }))
  ).toEqual([400, 'Choose a published release']);
});

it('goes back only for the chosen targets and products', async () => {
  const web = await tracked('web', 'web');
  const phone = await tracked('app', 'phone');
  const source = await publish([web, phone], [a, b]);
  const done = await rollBack(source, { target_ids: [phone.id], product_ids: [b] });
  expect(done.channels.map(one => one.channel)).toEqual(['app']);
  expect(await rowOf(phone, b)).toBeUndefined();
  expect(await rowOf(phone, a)).toBeDefined();
  expect(received.get(urlOf('web'))).toHaveLength(1);

  // What went back already is told of, and the rest can still follow
  const report = await preview(source);
  expect(report.rows.filter(row => row.blocker !== null)).toMatchObject([
    { target_id: phone.id, product_id: b, blocker: 'newer_delivery' }
  ]);
  expect((await rollBack(source)).state).toBe('published');
  expect(await db.listings.listed(phone.id)).toEqual([]);
  expect(await db.listings.listed(web.id)).toEqual([]);
});

it('sends a feed what it held before, with its other products and current prices', async () => {
  const feed = await newFeed('web', 'feed');
  const lamp = await newProduct('Lamp');
  const sofa = await newProduct('Sofa');
  for (const id of [a, b, lamp, sofa]) await setValue(id, price, '10.00 USD');
  await publish([feed], [a, lamp]);
  await setTitle(a, 'Wrong chair');
  await setValue(a, price, '12.00 USD');
  const source = await publish([feed], [a, b]);
  expect(feedOf('feed').map(([name]) => name)).toEqual(['Lamp', 'Table', 'Wrong chair']);

  const report = await preview(source);
  expect(report.channels[0]!.targets).toMatchObject([
    { restores: 1, unpublishes: 1, keeps: expect.arrayContaining([price]) }
  ]);
  expect((await rollBack(source)).state).toBe('published');
  expect(feedOf('feed')).toEqual([
    ['Chair', '12.00 USD'],
    ['Lamp', '10.00 USD']
  ]);
  expect((await db.listings.listed(feed.id)).map(listing => listing.entity_id).sort()).toEqual(
    [a, lamp].sort()
  );
  // The next release adds to what it went back to
  await publish([feed], [sofa]);
  expect(feedOf('feed').map(([name]) => name)).toEqual(['Chair', 'Lamp', 'Sofa']);
});

it('puts back variants that a release no longer had', async () => {
  const type = await json<{ default_family_id: string }>(
    call('GET', `${base}/entity-types/${typeId}`)
  );
  const definition = await post<{ id: string }>(
    `${base}/families/${type.default_family_id}/variant-definitions`,
    { code: 'sizes', label: 'Sizes', levels: [{ axes: [size], attributes: [] }] }
  );
  const shirt = (
    await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: typeId,
      status: 'active',
      variant_definition_id: definition.id
    })
  ).id;
  await setTitle(shirt, 'Shirt');
  await setValue(shirt, price, '10.00 USD');
  const newVariant = async (value: string) =>
    (
      await post<{ id: string }>(`${base}/entities`, {
        entity_type_id: typeId,
        status: 'active',
        parent_id: shirt,
        axis_values: { [size]: value }
      })
    ).id;
  const small = await newVariant('S');
  const large = await newVariant('L');
  await json(call('PATCH', `${base}/channels/web`, { syndication_level: 1 }));
  const feed = await newFeed('web', 'feed');
  const web = await tracked('web', 'web');
  await publish([feed, web], [shirt]);
  await json(call('PATCH', `${base}/entities/${large}`, { status: 'draft' }));
  const source = await publish([feed, web], [shirt]);
  for (const target of [feed, web]) {
    expect((await db.listings.listed(target.id)).map(one => one.entity_id)).toEqual([small]);
  }
  expect((await rollBack(source)).state).toBe('published');
  for (const target of [feed, web]) {
    expect((await db.listings.listed(target.id)).map(one => one.entity_id).sort()).toEqual(
      [small, large].sort()
    );
  }
});

it('keeps the images of what a feed can go back to', async () => {
  const feed = await newFeed('web', 'feed');
  await setValue(a, price, '10.00 USD');
  await publish([feed], [a]);
  const { row, ...listing } = (await rowOf(feed, a))!;
  const images = ['/api/public/images/default/aa.jpg'];
  await db.listings.record(
    'default',
    feed.id,
    [{ ...listing, row: { ...row, images } }],
    listing.run_id,
    listing.release_id,
    new Date()
  );
  await setTitle(a, 'Wrong chair');
  const source = await publish([feed], [a]);
  const long = new Date(Date.now() - 30 * 86_400_000);
  await db.assets.createAsset({
    id: 'image',
    workspace_id: 'default',
    kind: 'image',
    name: 'chair.jpg',
    content_type: 'image/jpeg',
    size: 10,
    sha256: 'a'.repeat(64),
    file_key: 'original',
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
    created_at: long,
    updated_at: long
  });
  await db.assetDelivery.retireRendition(
    {
      workspace_id: 'default',
      asset_id: 'image',
      channel_code: 'web',
      rendition_code: 'feed',
      file_key: 'aa',
      content_type: 'image/jpeg',
      width: 1,
      height: 1,
      size: 10,
      source_sha256: 'a'.repeat(64),
      spec: '{}',
      created_at: long
    },
    long
  );
  const storage = { delete: async () => undefined };
  await createRetiredRenditionsJob(
    db,
    storage as unknown as Parameters<typeof createRetiredRenditionsJob>[1]
  ).handler({ signal: new AbortController().signal } as never);
  expect(await db.assetDelivery.getRenditionByFile('default', 'aa')).not.toBeNull();
  await rollBack(source);
  expect((await rowOf(feed, a))!.row.images).toEqual(images);
});

it('leaves price and stock as they are by the time it is sent', async () => {
  const web = await tracked('web', 'web', { fast_path: { fields: [stock] } });
  await setValue(a, stock, '5');
  await publish([web], [a]);
  await setTitle(a, 'Wrong chair');
  await setValue(a, stock, '4');
  const source = await publish([web], [a]);
  const report = await preview(source);
  expect(report.channels[0]!.targets).toMatchObject([{ restores: 1, keeps: [stock] }]);
  await update(web, a, stock, '3');
  // A change of stock does not make what was looked at out of date
  expect((await preview(source)).fingerprint).toBe(report.fingerprint);
  await json(request(source, report));
  await update(web, a, stock, '2');
  await runJobs();
  expect(JSON.parse(latest('web')!)).toMatchObject({
    operations: [{ operation: 'restore', values: { [title]: 'Chair', [stock]: '2' } }]
  });
  expect((await rowOf(web, a))!.row.values).toEqual({ [title]: 'Chair', [stock]: '2' });
});

it('leaves out what is blocked and tells why', async () => {
  const web = await tracked('web', 'web');
  const plain = await newTarget('app', 'plain');
  const source = await publish([web, plain], [a, b]);
  await publish([web], [b], { exclusions: [] });
  const report = await preview(source);
  expect(report.blockers).toBe(2);
  expect(report.rows).toEqual(
    expect.arrayContaining([
      { target_id: plain.id, product_id: null, operation: null, blocker: 'not_tracked' },
      { target_id: web.id, product_id: b, operation: null, blocker: 'newer_delivery' }
    ])
  );
  const done = await rollBack(source);
  expect(done).toMatchObject({ state: 'published', products: 1 });
  expect(undone('web')).toEqual([['unpublish', null]]);
  expect(received.get(urlOf('plain'))).toHaveLength(1);
  expect(await refusal(request(source, await preview(source)))).toEqual([
    400,
    'Nothing of this can be rolled back'
  ]);
});

it('goes back on the others when a target fails, and on that one when it is sent again', async () => {
  const web = await tracked('web', 'web');
  const phone = await tracked('app', 'phone');
  const feed = await newFeed('app', 'feed');
  for (const id of [a, b]) await setValue(id, price, '10.00 USD');
  await publish([web, phone, feed], [a]);
  await setTitle(a, 'Wrong chair');
  const source = await publish([web, phone, feed], [a]);
  refusing.add(urlOf('phone')).add(urlOf('feed'));
  const partial = await rollBack(source);
  expect(partial.state).toBe('partial');
  expect([web, phone, feed].map(target => statusOf(partial, target))).toEqual([
    'succeeded',
    'failed',
    'failed'
  ]);
  const twice = await act(partial, 'retry');
  expect(twice.state).toBe('partial');
  refusing.clear();
  const done = await act(twice, 'retry');
  expect(done.state).toBe('published');
  expect(received.get(urlOf('web'))).toHaveLength(3);
  expect(undone('phone')).toEqual([['restore', 'Chair']]);
  expect(feedOf('feed')).toEqual([['Chair', '10.00 USD']]);
});

it('is not sent again where something else has been sent since', async () => {
  const phone = await tracked('app', 'phone');
  const source = await publish([phone], [a]);
  refusing.add(urlOf('phone'));
  const failed = await rollBack(source);
  expect(failed.state).toBe('failed');
  refusing.clear();
  await publish([phone], [b]);
  expect(
    await refusal(call('POST', `${releases}/${failed.id}/retry`, { revision: failed.revision }))
  ).toEqual([400, 'phone was sent something else since']);
});

it('can go back on a release that reached its target at the second attempt', async () => {
  const web = await tracked('web', 'web');
  await publish([web], [a]);
  await setTitle(a, 'Wrong chair');
  refusing.add(urlOf('web'));
  const failed = await publish([web], [a]);
  refusing.clear();
  const source = await act(failed, 'retry');
  expect((await rollBack(source)).state).toBe('published');
  expect(undone('web')).toEqual([['restore', 'Chair']]);
});

it('is signed off again before it goes to a target that was edited', async () => {
  await requireSignOff(0);
  const web = await newFeed('web', 'web');
  await setValue(a, price, '10.00 USD');
  await publish([web], [a]);
  const first = (await json<WorkspaceRelease[]>(call('GET', releases)))[0]!;
  await signIn('approver');
  const source = await act(first, 'approve');
  await signIn('admin');
  const made = await json<WorkspaceRelease>(request(source, await preview(source)));
  refusing.add(urlOf('web'));
  await signIn('approver');
  const failed = await act(made, 'approve');
  await signIn('admin');
  await edit(web, { config: { url: urlOf('moved') }, secret: 'delivery-signing-secret' });
  expect((await act(failed, 'retry')).state).toBe('waiting_approval');
});

it('does not go back on a release that took products off', async () => {
  const web = await tracked('web', 'web');
  await publish([web], [a]);
  const removal = await publish([web], [a], { action: 'remove' });
  expect(removal.state).toBe('published');
  expect(
    await refusal(call('POST', `${releases}/${removal.id}/rollback/preview`, { selection: {} }))
  ).toEqual([400, 'Choose a published release']);
});

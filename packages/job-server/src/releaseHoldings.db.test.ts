import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { PublicationOptions, Release } from '../../api-types/src/releasesContract';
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
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { createRetiredRenditionsJob } from '@hyllahq/server/domain/assets/retiredRenditions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let note: string;
let a: string;
let b: string;
let feedColumns: { name: string; source: Record<string, string> }[];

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

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createReleaseJob(db),
      createDeliveryJob(db, config),
      createPublicationJob(db, config)
    ],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'holdings-worker',
    name: 'Holdings worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  for (let pass = 0; pass < 3; pass++) {
    await server.poll();
    await server.idle();
  }
};

const newTarget = (name: string, more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${channel}/deliveries`, { name, method: 'file', ...more });

const pathOf = (target: DeliveryTarget) => `${channel}/deliveries/${target.id}`;

/** The file of a run, or of the latest one that succeeded. */
const fileOf = async (target: DeliveryTarget, run?: string) => {
  const id = run ?? (await runsOf(target)).find(one => one.status === 'succeeded')!.id;
  return (await call('GET', `${pathOf(target)}/runs/${id}/file`)).text();
};

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${pathOf(target)}/runs`));

const newProduct = async (name: string) => {
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  await setValue(id, title, name);
  return id;
};

const setValue = (id: string, attribute: string, value: string) =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/*/*/*`, { value }));

const releaseOf = (id: string) => json<Release>(call('GET', `${channel}/releases/${id}`));

const plan = async (
  targets: DeliveryTarget[],
  ids: string[],
  options: Partial<PublicationOptions> = {}
) => {
  const { id } = await post<Release>(`${channel}/releases`, {
    name: 'Planned',
    locale: '',
    selection: { entity_type_id: typeId, ids },
    publication: { timing: { mode: 'now' }, targets: targets.map(target => target.id), ...options }
  });
  await runJobs();
  return releaseOf(id);
};

const confirm = async ({ id, publication }: Release) => {
  await post(`${channel}/releases/${id}/confirm`, { revision: publication!.revision });
  await runJobs();
  await runJobs();
  return releaseOf(id);
};

const publish = async (...planned: Parameters<typeof plan>) => {
  const release = await confirm(await plan(...planned));
  expect(release.publication).toMatchObject({ state: 'published' });
  return release;
};

const heldBy = async (target: DeliveryTarget) =>
  (await db.listings.listed(target.id)).map(listing => listing.entity_id).sort();

const newFeed = () =>
  newTarget('Feed', {
    format: 'openai_jsonl',
    follows: 'releases',
    output_template: feedColumns
  });

beforeEach(async () => {
  db = await createTestDatabase();
  const password = 'correct horse';
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const session = await call('POST', '/auth/login', { username: 'admin', password });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: [] });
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
  note = await newAttribute('note');
  const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  feedColumns = [
    { name: 'title', source: { type: 'field', field: title } },
    text('description', 'A product'),
    text('url', 'https://shop.example/p'),
    text('image_url', 'https://shop.example/p.jpg'),
    text('brand', 'Acme'),
    text('seller_name', 'Acme Store'),
    text('availability', 'in_stock'),
    text('price', '12.00 USD'),
    text('target_countries', 'US'),
    text('store_country', 'US')
  ];
  a = await newProduct('Chair');
  b = await newProduct('Table');
});

afterEach(() => db.core.close());

/** The titles in a feed. */
const titlesIn = (feed: string) =>
  feed
    .trim()
    .split('\n')
    .filter(line => line !== '')
    .map(line => (JSON.parse(line) as { title: string }).title)
    .sort();

const planned = (release: Release) => release.publication!.targets[0]!;

it('updates the products of a release in a feed and leaves the others', async () => {
  const feed = await newFeed();
  const first = await publish([feed], [a, b]);
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'Table']);

  await setValue(a, title, 'Unreleased chair');
  await setValue(b, title, 'New table');
  const checked = await plan([feed], [b], { send: 'changes' });
  expect(planned(checked)).toMatchObject({
    complete: true,
    records: 1,
    unchanged: 0,
    removed: 0,
    held_after: 2
  });
  const second = await confirm(checked);
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'New table']);
  // Each product is still of the release that put it there
  const releases = new Map(
    (await db.listings.listed(feed.id)).map(listing => [listing.entity_id, listing.release_id])
  );
  expect(releases).toEqual(
    new Map([
      [a, first.id],
      [b, second.id]
    ])
  );
  expect(await db.deliveries.listRuns(feed.id, 1)).toMatchObject([{ records: 2 }]);
});

it('keeps the values a feed holds when a field of the channel gets another name', async () => {
  const feed = await newFeed();
  await publish([feed], [a, b]);
  const early = await post<Release>(`${channel}/releases`, {
    name: 'Early',
    locale: '',
    selection: { entity_type_id: typeId, ids: [a, b] }
  });
  await runJobs();
  const before = planned(await plan([feed], [a, b], { send: 'changes' }));
  expect(before.unchanged).toBe(2);
  const nameTitle = (target_field: string) =>
    json(call('PATCH', channel, { attribute_mappings: [{ attribute_id: title, target_field }] }));
  await nameTitle('name');
  // Nothing is different for the feed
  expect(planned(await plan([feed], [a, b], { send: 'changes' }))).toEqual(before);

  await setValue(b, title, 'New table');
  await publish([feed], [b], { send: 'changes' });
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'New table']);

  // Once more, with rows that are held under two earlier names
  await nameTitle('heading');
  const chair = await publish([feed], [a], { action: 'remove' });
  expect(chair.publication!.targets[0]).toMatchObject({ removed: 1 });
  expect(titlesIn(await fileOf(feed))).toEqual(['New table']);

  // A release that was captured under the first name
  await post(`${pathOf(feed)}/run`, { release_id: early.id });
  await runJobs();
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'Table']);
});

it('adds a release without a delivery plan to a feed as well', async () => {
  const feed = await newFeed();
  await publish([feed], [a]);
  const { id } = await post<Release>(`${channel}/releases`, {
    name: 'Plain',
    locale: '',
    selection: { entity_type_id: typeId, ids: [b] }
  });
  await runJobs();
  await post(`${pathOf(feed)}/run`, { release_id: id });
  await runJobs();
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'Table']);
});

it('sends only what changed for each target, so that one that missed a release catches up', async () => {
  const layout = [{ name: 'Name', source: { type: 'field', field: title } }];
  const more = { follows: 'releases', output_template: layout };
  const one = await newTarget('One', more);
  const two = await newTarget('Two', more);
  await publish([one, two], [a, b]);
  await setValue(a, title, 'New chair');
  await publish([one], [a]);
  // The targets do not receive the note
  await setValue(b, note, 'Internal');

  const checked = await plan([one, two], [a, b], { send: 'changes' });
  const byId = new Map(checked.publication!.targets.map(target => [target.id, target]));
  expect(byId.get(one.id)).toMatchObject({ status: 'unchanged', records: 0, unchanged: 2 });
  expect(byId.get(two.id)).toMatchObject({ status: 'pending', records: 1, unchanged: 1 });
  expect((await confirm(checked)).publication!.state).toBe('published');
  expect(JSON.parse(await fileOf(two))).toEqual([{ Name: 'New chair' }]);
  expect(await db.deliveries.listRuns(one.id, 10)).toHaveLength(2);

  const nothing = await plan([one, two], [a, b], { send: 'changes' });
  expect(nothing.publication!.targets.map(target => target.status)).toEqual([
    'unchanged',
    'unchanged'
  ]);
  expect(
    await refusal(
      call('POST', `${channel}/releases/${nothing.id}/confirm`, {
        revision: nothing.publication!.revision
      })
    )
  ).toEqual([400, 'No products can be sent']);
});

it('can send a target that holds nothing everything the channel publishes', async () => {
  const other = await newFeed();
  await publish([other], [a]);
  const feed = await newTarget('New feed', {
    format: 'openai_jsonl',
    follows: 'releases',
    output_template: feedColumns
  });
  const checked = await plan([other, feed], [a], { first_release: 'everything' });
  const byId = new Map(checked.publication!.targets.map(target => [target.id, target]));
  expect(byId.get(other.id)).toMatchObject({ first: false, records: 1, held_after: 1 });
  expect(byId.get(feed.id)).toMatchObject({ first: true, records: 2, held_after: 2 });
  await confirm(checked);
  expect(titlesIn(await fileOf(feed))).toEqual(['Chair', 'Table']);
  expect(titlesIn(await fileOf(other))).toEqual(['Chair']);
});

it.each(['json', 'csv', 'openai_jsonl'] as const)(
  'takes products off a %s target',
  async format => {
    const target = await newTarget('Shop', {
      format,
      follows: 'releases',
      ...(format === 'openai_jsonl' ? { output_template: feedColumns } : {})
    });
    await publish([target], [a, b]);
    const checked = await plan([target], [a], { action: 'remove' });
    expect(planned(checked)).toMatchObject({ removed: 1, held_after: 1, status: 'pending' });
    await confirm(checked);
    expect(await heldBy(target)).toEqual([b]);
    const file = await fileOf(target);
    if (format === 'openai_jsonl') expect(titlesIn(file)).toEqual(['Table']);
    else if (format === 'csv') expect(file).toContain(`unpublish,${a},`);
    else expect(JSON.parse(file)).toMatchObject({ operations: [{ entity_id: a }] });

    // It is not there any more
    const again = await plan([target], [a], { action: 'remove' });
    expect(planned(again)).toMatchObject({ removed: 0, status: 'unchanged' });
    // The next release is compared with the one that sent products
    const next = await publish([target], [a]);
    expect(await heldBy(target)).toEqual([a, b].sort());
    expect(next.publication!.previous_release_id).not.toBe(checked.id);
  }
);

it('does not take products off after reviews', async () => {
  const target = await newFeed();
  const response = await call('POST', `${channel}/releases`, {
    name: 'Remove',
    locale: '',
    selection: { entity_type_id: typeId, ids: [a] },
    publication: { timing: { mode: 'after_reviews' }, targets: [target.id], action: 'remove' }
  });
  expect(response.status).toBe(400);
});

it('drops what was archived or left the catalog from the feed', async () => {
  await post(`${base}/catalogs`, { code: 'retail', label: 'Retail' });
  const c = await newProduct('Lamp');
  for (const id of [a, b, c]) {
    await post(`${base}/entities/${id}/catalogs`, { catalog_code: 'retail' });
  }
  await json(call('PATCH', channel, { catalog_code: 'retail' }));
  const feed = await newFeed();
  await publish([feed], [a, b, c]);
  await post(`${base}/entities/${a}/archive`, { reason: 'discontinued' });
  await json(call('DELETE', `${base}/entities/${b}/catalogs/retail`));
  const checked = await plan([feed], [c]);
  expect(planned(checked)).toMatchObject({ held_after: 1 });
  await confirm(checked);
  expect(titlesIn(await fileOf(feed))).toEqual(['Lamp']);
  expect(await heldBy(feed)).toEqual([c]);
});

it('checks a waiting release again once another one was sent first', async () => {
  const feed = await newFeed();
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const waiting = await confirm(await plan([feed], [a], { timing: { mode: 'scheduled', at } }));
  expect(waiting.publication!.state).toBe('scheduled');
  expect(waiting.captured_at).not.toBeNull();
  await publish([feed], [b]);

  const held = await releaseOf(waiting.id);
  expect(held.publication).toMatchObject({ state: 'checked', error: 'target_changed' });
  expect(held.captured_at).toBeNull();
  expect(await db.releases.listRecords(waiting.id)).toEqual([]);
  const inbox = () =>
    json<{ items: { kind: string; release_id: string }[] }>(call('GET', `${base}/notifications`));
  expect((await inbox()).items.filter(item => item.kind === 'release.recheck')).toMatchObject([
    { release_id: waiting.id }
  ]);
  const { revision, options } = held.publication!;
  const path = `${channel}/releases/${waiting.id}`;
  expect(await refusal(call('POST', `${path}/confirm`, { revision }))).toEqual([
    400,
    'Check the release again first'
  ]);
  await setValue(a, title, 'Later chair');
  await post(`${path}/precheck`, { revision, options });
  await runJobs();
  const again = await confirm(await releaseOf(waiting.id));
  expect(again.publication).toMatchObject({ state: 'scheduled', error: null });

  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(Date.parse(at) + 60_000));
    await runJobs();
    await runJobs();
  } finally {
    vi.useRealTimers();
  }
  expect(titlesIn(await fileOf(feed))).toEqual(['Later chair', 'Table']);
});

it('asks for sign-off again when a target changed', async () => {
  const feed = await newFeed();
  const quick = await plan([feed], [b]);
  const role = await post<{ id: string }>(`${base}/roles`, {
    label: 'Approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  const policy = (above: number | null) =>
    json(
      call('PUT', `${base}/release-policy`, {
        policy: above === null ? { role_id: role.id, above_products: null } : null
      })
    );
  await policy(null);
  const waiting = await confirm(await plan([feed], [a]));
  expect(waiting.publication!.state).toBe('waiting_approval');
  await policy(0);
  await confirm(quick);
  expect((await releaseOf(waiting.id)).publication).toMatchObject({
    state: 'checked',
    approval_role: null
  });
});

it('keeps the image of a held product until nothing links to it', async () => {
  const feed = await newFeed();
  await publish([feed], [a]);
  const deleted: string[] = [];
  const storage = {
    delete: async (_workspace: string, _scope: string, key: string) => {
      deleted.push(key);
    }
  } as unknown as Parameters<typeof createRetiredRenditionsJob>[1];
  const asset = {
    id: 'image',
    workspace_id: 'default',
    kind: 'image' as const,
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
    source: 'uploaded' as const,
    licence: 'unknown' as const,
    licence_holder: null,
    licence_note: null,
    expires_at: null,
    phash: null,
    duplicate_of: null,
    duplicate_kind: null,
    duplicate_dismissed: false,
    created_by: null,
    updated_by: null,
    created_at: new Date(),
    updated_at: new Date()
  };
  await db.assets.createAsset(asset);
  const long = new Date(Date.now() - 30 * 86_400_000);
  const rendition = (file_key: string) => ({
    workspace_id: 'default',
    asset_id: 'image',
    channel_code: 'web',
    rendition_code: 'feed',
    file_key,
    content_type: 'image/jpeg',
    width: 1,
    height: 1,
    size: 10,
    source_sha256: 'a'.repeat(64),
    spec: '{}',
    created_at: long
  });
  for (const key of ['aa', 'bb']) await db.assetDelivery.retireRendition(rendition(key), long);
  await db.assetDelivery.retireRendition(rendition('cc'), new Date());
  const [listing] = await db.listings.listed(feed.id);
  await db.listings.record(
    'default',
    feed.id,
    [{ ...listing!, row: { ...listing!.row, images: ['/api/public/images/default/aa.jpg'] } }],
    listing!.run_id,
    listing!.release_id,
    new Date()
  );
  const purge = () =>
    createRetiredRenditionsJob(db, storage).handler({
      signal: new AbortController().signal
    } as never);
  await purge();
  // One retired lately may still be in what is being sent
  expect(deleted).toEqual(['bb']);
  expect(await db.assetDelivery.getRenditionByFile('default', 'aa')).not.toBeNull();
  await publish([feed], [a], { action: 'remove' });
  await purge();
  expect(deleted).toEqual(['bb', 'aa']);
});

import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { PublicationOptions, Release } from '../../api-types/src/releasesContract';
import type { WorkspaceReleaseIssue } from '../../api-types/src/workspaceReleasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createAmazonStatusJob } from '@hyllahq/server/domain/deliveries/amazon/amazonStatusJob';
import { startFakeSpApi } from '@hyllahq/server/domain/deliveries/amazon/testing/fakeSpApi';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { createMerchantStatusJob } from '@hyllahq/server/domain/deliveries/merchant/merchantStatusJob';
import {
  SERVICE_ACCOUNT,
  startFakeMerchantApi
} from '@hyllahq/server/domain/deliveries/merchant/testing/fakeMerchantApi';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const base = '/workspaces/default';
const channel = `${base}/channels/web`;
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});

type Field = 'name' | 'sku' | 'color' | 'link' | 'price' | 'stock';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let config: ReturnType<typeof loadServerConfig>;
let amazon: Awaited<ReturnType<typeof startFakeSpApi>>;
let google: Awaited<ReturnType<typeof startFakeMerchantApi>>;
let cookie: string;
let typeId: string;
let familyId: string;
let bag: string;
let red: string;
let blue: string;
let box: string;
const ids = {} as Record<Field, string>;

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

const setValue = (id: string, field: Field, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${ids[field]}/*/*/*`, { value }));

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createReleaseJob(db),
      createDeliveryJob(db, config),
      createFastPathJob(db, config),
      createAmazonStatusJob(db, config),
      createMerchantStatusJob(db, config),
      createPublicationJob(db, config)
    ],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'api-releases-worker',
    name: 'API releases worker',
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

/** Runs a schedule of a target now. */
const trigger = async (name: string) => {
  const schedule = await db.jobs.getScheduleByName(name);
  await triggerSchedule(db, schedule!.id);
  await runJobs();
};

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target.id}/runs`));

const releaseOf = (id: string) => json<Release>(call('GET', `${channel}/releases/${id}`));

const plan = async (
  target: DeliveryTarget,
  products: string[],
  options: Partial<PublicationOptions> = {}
) => {
  const { id } = await post<Release>(`${channel}/releases`, {
    name: 'Planned',
    locale: '',
    selection: { entity_type_id: typeId, ids: products },
    publication: { timing: { mode: 'now' }, targets: [target.id], ...options }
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

const issuesOf = async (release: Release, kind: string) =>
  (
    await json<{ issues: WorkspaceReleaseIssue[] }>(
      call('GET', `${base}/releases/${release.release.id}/precheck?kind=${kind}`)
    )
  ).issues.map(({ entity_id, reason }) => [
    entity_id,
    reason.kind === 'validation' ? reason.rejection.field : reason.kind,
    reason.kind === 'validation' ? reason.rejection.reason.code : null
  ]);

const amazonTarget = (more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Amazon',
    method: 'amazon',
    format: 'amazon_listings',
    follows: 'releases',
    secret: JSON.stringify({ client_secret: 'secret', refresh_token: 'refresh' }),
    amazon: amazonSettings(),
    ...more
  });

const amazonSettings = () => {
  const column = (attribute: string, field: Field) => ({
    attribute,
    source: { type: 'field', field: ids[field] }
  });
  return {
    marketplace_id: 'A1PA6795UKMFR9',
    seller_id: 'SELLER',
    client_id: 'client',
    sku_field: ids.sku,
    price_field: ids.price,
    stock_field: ids.stock,
    product_types: [
      {
        product_type: 'LUGGAGE',
        variation_theme: 'COLOR',
        columns: [column('item_name', 'name'), column('color', 'color')]
      }
    ]
  };
};

const merchantTarget = () => {
  const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  const field = (name: string, source: Field) => ({
    name,
    source: { type: 'field', field: ids[source] }
  });
  return post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Merchant Center',
    method: 'google_merchant',
    format: 'google_merchant',
    follows: 'releases',
    secret: JSON.stringify({
      type: 'service_account',
      client_email: SERVICE_ACCOUNT,
      private_key: privateKey
    }),
    output_template: [
      field('title', 'name'),
      field('link', 'link'),
      field('price', 'price'),
      text('description', 'A product'),
      text('image_link', 'https://shop.example/p.jpg'),
      text('availability', 'in_stock')
    ],
    merchant: {
      merchant_id: '42',
      data_source: 'accounts/42/dataSources/7',
      content_language: 'en',
      feed_label: 'DE'
    }
  });
};

const newRecord = async (parent: string | null, values: Partial<Record<Field, unknown>>) => {
  const id = randomUUID();
  const now = new Date();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: parent,
    variant_definition_id: null,
    axis_key: null,
    status: 'active',
    created_at: now,
    updated_at: now
  });
  for (const [field, value] of Object.entries(values)) await setValue(id, field as Field, value);
  return id;
};

const euro = (amount: string) => [{ amount, currency: 'EUR' }];
const sent = () => amazon.calls.map(item => `${item.method} ${item.sku}`).toSorted();
const nameOf = (sku: string) =>
  (amazon.listings.get(sku)?.['item_name'] as { value: string }[] | undefined)?.[0]?.value;
const stockOf = (sku: string) =>
  (
    amazon.listings.get(sku)?.['fulfillment_availability'] as { quantity: number }[] | undefined
  )?.[0]?.quantity;
const titleAtGoogle = (id: string) =>
  (google.products.get(`en~DE~${id}`)?.['productAttributes'] as { title: string } | undefined)
    ?.title;

beforeEach(async () => {
  [amazon, google] = await Promise.all([startFakeSpApi(), startFakeMerchantApi()]);
  config = loadServerConfig({
    JWT_SECRET: 'x'.repeat(32),
    AI_ENCRYPTION_KEY: 'k'.repeat(32),
    AMAZON_SP_API_URL: amazon.url,
    GOOGLE_MERCHANT_API_URL: google.url
  });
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
  await post(`${base}/channels`, {
    code: 'web',
    label: 'Web',
    locale_codes: [],
    syndication_level: 1,
    currency_codes: ['EUR']
  });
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
  familyId = (await db.entities.listFamilies('default', typeId))[0]!.id;
  for (const [code, type] of [
    ['name', 'text'],
    ['sku', 'text'],
    ['color', 'text'],
    ['link', 'text'],
    ['price', 'price'],
    ['stock', 'number']
  ] as const) {
    ids[code] = (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type,
        config: {},
        group_ids: [group.id]
      })
    ).id;
  }
  const link = 'https://shop.example/p';
  const offer = { price: euro('10.00'), stock: 4 };
  bag = await newRecord(null, { name: 'Suitcase', sku: 'BAG', link });
  red = await newRecord(bag, { sku: 'BAG-Red', color: 'Red', ...offer });
  blue = await newRecord(bag, { sku: 'BAG-Blue', color: 'Blue', ...offer });
  box = await newRecord(null, { name: 'Box', sku: 'BOX', link, ...offer });
});

afterEach(async () => {
  await db.core.close();
  await Promise.all([amazon.close(), google.close()]);
});

it('sends Amazon what a release froze, also of the product above the variants', async () => {
  const target = await amazonTarget();
  const checked = await plan(target, [bag, box]);
  expect(checked.publication!.targets).toMatchObject([{ status: 'pending', records: 3 }]);

  await post(`${channel}/releases/${checked.id}/confirm`, {
    revision: checked.publication!.revision
  });
  // Confirmed and frozen, and changed before the delivery itself runs
  const server = createJobServer({
    db,
    definitions: [createPublicationJob(db, config)],
    now: () => new Date(Date.now() + 10_000),
    id: 'freeze',
    name: 'Freeze',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
  expect((await releaseOf(checked.id)).captured_at).not.toBeNull();
  await setValue(bag, 'name', 'Changed later');
  await setValue(red, 'color', 'Changed later');
  await runJobs();
  await runJobs();

  expect((await releaseOf(checked.id)).publication).toMatchObject({ state: 'published' });
  expect(sent()).toEqual(['PUT BAG', 'PUT BAG-Blue', 'PUT BAG-Red', 'PUT BOX']);
  expect(nameOf('BAG')).toBe('Suitcase');
  expect(nameOf('BAG-Red')).toBe('Suitcase');
  expect(amazon.listings.get('BAG-Red')).toMatchObject({ color: [{ value: 'Red' }] });

  // Only the family changed, by what its parent holds too
  const next = await plan(target, [bag, box], { send: 'changes' });
  expect(next.publication!.targets).toMatchObject([{ records: 2, unchanged: 1 }]);
});

it('tells before a release is confirmed what Amazon would not take', async () => {
  const target = await amazonTarget();
  await publish(target, [box]);
  const nameless = await newRecord(null, { sku: 'NONE' });
  const copy = await newRecord(null, { name: 'Copy', sku: 'BOX' });
  const release = await plan(target, [nameless, copy, bag]);
  expect(release.publication!.state).toBe('checked');
  expect(release.publication!.targets).toMatchObject([{ status: 'pending', records: 2 }]);
  expect((await issuesOf(release, 'blocking')).toSorted()).toEqual(
    [
      [nameless, ids.name, 'required'],
      // Another product of the target has it
      [copy, ids.sku, 'duplicate']
    ].toSorted()
  );
});

it('counts a changed product type as a change, and stops when settings change after', async () => {
  const target = await amazonTarget();
  await publish(target, [box]);
  const same = await plan(target, [box], { send: 'changes' });
  expect(same.publication!.targets).toMatchObject([{ status: 'unchanged' }]);

  const settings = amazonSettings();
  settings.product_types[0]!.columns.pop();
  await json(
    call('PATCH', `${channel}/deliveries/${target.id}`, {
      amazon: {
        ...settings,
        product_types: [
          {
            ...settings.product_types[0],
            columns: [
              ...settings.product_types[0]!.columns,
              { attribute: 'color', source: { type: 'text', value: 'Brown' } }
            ]
          }
        ]
      }
    })
  );
  const changed = await plan(target, [box], { send: 'changes' });
  expect(changed.publication!.targets).toMatchObject([{ status: 'pending', records: 1 }]);
  await json(call('PATCH', `${channel}/deliveries/${target.id}`, { amazon: amazonSettings() }));
  expect((await confirm(changed)).publication).toMatchObject({ error: 'stale_precheck' });
});

it('keeps the price and stock that updates sent between releases', async () => {
  const target = await amazonTarget({ fast_path: { fields: [ids.price, ids.stock] } });
  const first = await publish(target, [box]);
  await setValue(box, 'name', 'Big box');
  const second = await plan(target, [box]);

  await setValue(box, 'stock', 1);
  await trigger(`delivery-fast:${target.id}`);
  expect(stockOf('BOX')).toBe(1);
  expect(nameOf('BOX')).toBe('Box');
  expect(await db.listings.listed(target.id)).toMatchObject([{ release_id: first.id }]);

  // An update is no delivery that puts a waiting release out of date, but what it holds changed
  const again = await plan(target, [box]);
  expect(second.publication!.state).toBe('checked');
  await setValue(box, 'stock', 7);
  expect((await confirm(again)).publication!.error).toBe('stale_precheck');
  const last = await confirm(await releaseOf(again.id));
  expect(last.publication!.state).toBe('published');
  expect(nameOf('BOX')).toBe('Big box');
  // The release froze 7, and Amazon keeps what the last update sent until the next one
  expect(stockOf('BOX')).toBe(1);
  await trigger(`delivery-fast:${target.id}`);
  expect(stockOf('BOX')).toBe(7);
});

it('shows on the release what Amazon refuses at once and finds later', async () => {
  const target = await amazonTarget();
  const issue = (message: string) => [
    { code: '90', message, severity: 'ERROR', attributeNames: ['color'] }
  ];
  amazon.refused.set('BAG-Red', issue('Bad colour'));
  const release = await publish(target, [bag, box]);
  expect(await issuesOf(release, 'refused')).toEqual([[red, ids.color, 'refused']]);
  expect(await issuesOf(release, 'blocking')).toEqual([]);

  amazon.later.set('BAG-Blue', issue('Not a colour'));
  await trigger(`amazon-status:${target.id}`);
  expect((await issuesOf(release, 'refused')).toSorted()).toEqual(
    [
      [red, ids.color, 'refused'],
      [blue, ids.color, 'processing']
    ].toSorted()
  );

  amazon.later.clear();
  await trigger(`amazon-status:${target.id}`);
  expect(await issuesOf(release, 'refused')).toEqual([[red, ids.color, 'refused']]);
});

it('fails a release of which Amazon refuses everything', async () => {
  amazon.refused.set('*', [{ code: '1', message: 'No', severity: 'ERROR', attributeNames: [] }]);
  const release = await confirm(await plan(await amazonTarget(), [box]));
  expect(release.publication).toMatchObject({ state: 'failed' });
  expect(await issuesOf(release, 'refused')).toEqual([[box, 'listing', 'refused']]);
});

it('takes what a release removes, and variants that are gone, off Amazon', async () => {
  const target = await amazonTarget();
  await publish(target, [bag, box]);
  await publish(target, [box], { action: 'remove' });
  expect([...amazon.listings.keys()].toSorted()).toEqual(['BAG', 'BAG-Blue', 'BAG-Red']);

  await json(call('PATCH', `${base}/entities/${red}`, { status: 'archived' }));
  await publish(target, [bag]);
  await runJobs();
  expect([...amazon.listings.keys()].toSorted()).toEqual(['BAG', 'BAG-Blue']);
});

it('says so when Amazon cannot be asked what it takes', async () => {
  const target = await amazonTarget({
    secret: JSON.stringify({ client_secret: 'secret', refresh_token: 'wrong' })
  });
  const release = await plan(target, [box]);
  expect(release.publication!.targets).toMatchObject([
    { status: 'failed', problem: 'schema_unavailable' }
  ]);
});

it('releases to Merchant Center, and renews with what was frozen', async () => {
  const target = await merchantTarget();
  const linkless = await newRecord(null, { name: 'No link', price: euro('1.00') });
  const checked = await plan(target, [box, bag, linkless]);
  expect(await issuesOf(checked, 'blocking')).toEqual([[linkless, 'link', 'required']]);
  const release = await confirm(checked);
  expect(release.publication).toMatchObject({ state: 'published' });
  expect(titleAtGoogle(box)).toBe('Box');

  await setValue(box, 'name', 'Changed later');
  google.calls.length = 0;
  await trigger(`merchant-status:${target.id}`);
  expect(google.calls).toEqual([]);

  const old = new Date(Date.now() - 8 * 86_400_000);
  const item = (await db.deliveries.listMerchantItems(target.id)).find(
    one => one.entity_id === box
  )!;
  await db.deliveries.saveMerchantItem({ ...item, sent_at: old });
  await trigger(`merchant-status:${target.id}`);
  expect(google.calls).toMatchObject([{ method: 'POST', offerId: box }]);
  expect(titleAtGoogle(box)).toBe('Box');
  expect((await runsOf(target))[0]).toMatchObject({
    release_id: release.id,
    status: 'succeeded',
    records: 1
  });

  google.statuses.set(box, {
    itemLevelIssues: [
      { code: 'c', severity: 'DISAPPROVED', attribute: 'title', description: 'Bad title' }
    ]
  });
  await trigger(`merchant-status:${target.id}`);
  expect(await issuesOf(release, 'refused')).toEqual([[box, 'title', 'processing']]);

  await publish(target, [box], { action: 'remove' });
  expect(titleAtGoogle(box)).toBeUndefined();
});

it('blocks a rollback, and takes no releases for a data pool', async () => {
  const target = await amazonTarget();
  const release = await publish(target, [box]);
  const preview = await post<{ rows: unknown[] }>(
    `${channel}/releases/${release.id}/rollback/preview`,
    { selection: { target_ids: [target.id] } }
  );
  expect(preview.rows).toMatchObject([{ blocker: 'not_supported' }]);

  const refused = await call('POST', `${channel}/deliveries`, {
    name: 'Pool',
    method: 'file',
    format: 'gdsn_xml',
    follows: 'releases'
  });
  expect(refused.status).toBe(400);
});

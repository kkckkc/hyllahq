import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app';
import { argon2PasswordHasher } from '../../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../../auth/jwtTokenService';
import { loadServerConfig } from '../../../config';
import { seededTestDatabase } from '../../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../../db/database';
import { createAdminUser } from '../../auth/createAdminUser';
import type { JobContext, JobDefinition } from '../../jobs/jobDefinition';
import { createDeliveryJob } from '../deliveryJob';
import { merchantStatusScheduleName } from '../deliveryScheduling';
import { createMerchantStatusJob } from './merchantStatusJob';
import { SERVICE_ACCOUNT, startFakeMerchantApi } from './testing/fakeMerchantApi';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});
const key = JSON.stringify({ client_email: SERVICE_ACCOUNT, private_key: privateKey });

const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let fake: Awaited<ReturnType<typeof startFakeMerchantApi>>;
let config: ReturnType<typeof loadServerConfig>;
let cookie: string;
let targetId: string;
let first: string;
let second: string;
const ids = {} as Record<string, string>;

const call = async (method: string, path: string, body?: unknown) => {
  const response = await app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = (await response.json()) as never;
  expect(response.ok, `${method} ${path}: ${JSON.stringify(json)}`).toBe(true);
  return json;
};

const setValue = (entity: string, attribute: string, value: unknown) =>
  call('PUT', `${base}/entities/${entity}/values/${attribute}/*/*/*`, { value });

const run = async <T>(definition: JobDefinition<T>, runId: string, payload: T) => {
  const context: JobContext<T> = {
    runId,
    payload,
    attempt: 1,
    signal: new AbortController().signal,
    workspaceId: 'default',
    createdBy: null,
    checkpoint: null,
    commitChunk: (async (work: (tx: DatabaseAdapter) => Promise<unknown>) => {
      await db.core.transaction(tx => work(tx));
    }) as JobContext<T>['commitChunk']
  };
  return definition.handler(context);
};

/** Runs what is queued, or starts a delivery and runs it. */
const deliver = async (queue = true) => {
  if (queue) await call('POST', `${base}/channels/web/deliveries/${targetId}/run`, {});
  const [latest] = await db.deliveries.listRuns(targetId, 1);
  fake.calls.length = 0;
  await run(createDeliveryJob(db, config), latest!.job_run_id!, { target_id: targetId });
  return (await db.deliveries.listRuns(targetId, 1))[0]!;
};

const poll = () => run(createMerchantStatusJob(db, config), randomUUID(), { target_id: targetId });

const approved = { destinationStatuses: [{ approvedCountries: ['DE'] }] };
const problem = (overrides: Record<string, unknown> = {}) => ({
  code: 'image_link_broken',
  severity: 'DISAPPROVED',
  attribute: 'image link',
  description: 'Broken image',
  applicableCountries: ['DE'],
  ...overrides
});
const disapproved = {
  destinationStatuses: [{ disapprovedCountries: ['DE'] }],
  itemLevelIssues: [problem(), problem({ applicableCountries: ['AT'] })]
};
const processing = (entity: string) => ({
  entity_id: entity,
  field: 'image_link',
  reason: { code: 'processing', message: 'Broken image' }
});

const itemOf = async (entity: string) =>
  (await db.deliveries.listMerchantItems(targetId)).find(item => item.entity_id === entity)!;
const rejectionsOf = (entity: string) => db.rejections.listRejections('default', [entity], 'web');
const latestRun = async () => (await db.deliveries.listRuns(targetId, 1))[0]!;

const sent = () => fake.calls.map(item => `${item.method} ${item.offerId}`);

const createApplication = () =>
  createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });

// The setup is the same for every test, so SQLite copies what the first one built
const createDatabase = seededTestDatabase(async seeded => {
  db = seeded;
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  app = createApplication();
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'correct horse' })
  });
  cookie = login.headers
    .getSetCookie()
    .map(item => item.split(';')[0])
    .join('; ');

  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'en',
    fallback_code: null,
    enabled: true,
    created_at: now
  });
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en'],
    catalog_code: null,
    category_trees: [],
    syndication_level: 1,
    currency_codes: ['EUR'],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  const typeId = randomUUID();
  const familyId = randomUUID();
  const groupId = randomUUID();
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
  await db.attributes.createGroup({
    id: groupId,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [groupId]);
  for (const code of ['title', 'description', 'link', 'image_link', 'availability', 'price']) {
    const created = (await call('POST', `${base}/attributes`, {
      code,
      label: code,
      type: code === 'price' ? 'price' : 'text',
      config: {},
      group_ids: [groupId]
    })) as { id: string };
    ids[code] = created.id;
  }
  const product = async (title: string) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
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
    await setValue(id, ids.title!, title);
    await setValue(id, ids.description!, `About ${title}`);
    await setValue(id, ids.link!, `https://shop.example/${id}`);
    await setValue(id, ids.image_link!, `https://shop.example/${id}.jpg`);
    await setValue(id, ids.availability!, 'in_stock');
    await setValue(id, ids.price!, [{ amount: '10.00', currency: 'EUR' }]);
    return id;
  };
  first = await product('Suitcase');
  second = await product('Backpack');
});

const createTarget = (overrides: Record<string, unknown> = {}) =>
  call('POST', `${base}/channels/web/deliveries`, {
    name: 'Merchant Center',
    method: 'google_merchant',
    format: 'google_merchant',
    locale: 'en',
    secret: key,
    output_template: ['title', 'description', 'link', 'image_link', 'availability', 'price'].map(
      name => ({ name, source: { type: 'field', field: ids[name] } })
    ),
    merchant: {
      merchant_id: '42',
      data_source: 'accounts/42/dataSources/7',
      content_language: 'en',
      feed_label: 'DE'
    },
    ...overrides
  }) as Promise<{ id: string; has_secret: boolean }>;

beforeEach(async () => {
  fake = await startFakeMerchantApi();
  config = loadServerConfig({
    JWT_SECRET: 'x'.repeat(32),
    AI_ENCRYPTION_KEY: 'k'.repeat(32),
    GOOGLE_MERCHANT_API_URL: fake.url
  });
  db = await createDatabase();
  app = createApplication();
  targetId = (await createTarget()).id;
});

afterEach(async () => {
  await db.core.close();
  await fake.close();
});

describe('Merchant Center delivery', () => {
  it('puts every product in the data source, and signs in once', async () => {
    const result = await deliver();
    expect(result).toMatchObject({ status: 'succeeded', records: 2, rejected_records: 0 });
    const position = await db.events.headSequence('default');
    expect(await db.deliveries.latestRun(targetId, false)).toMatchObject({
      history_sequence: position
    });
    expect(result.bytes).toBeGreaterThan(0);
    expect(sent().toSorted()).toEqual([`POST ${first}`, `POST ${second}`].toSorted());
    expect(fake.products.get(`en~DE~${first}`)).toMatchObject({
      productAttributes: {
        title: 'Suitcase',
        availability: 'IN_STOCK',
        price: { amountMicros: '10000000', currencyCode: 'EUR' }
      }
    });
    expect(fake.tokens()).toBe(1);
  });

  it('keeps the key hidden, and does not take a key that is not one', async () => {
    const [listed] = (await call('GET', `${base}/channels/web/deliveries`)) as Record<
      string,
      unknown
    >[];
    expect(listed).toMatchObject({ has_secret: true, merchant: { merchant_id: '42' } });
    expect(JSON.stringify(listed)).not.toContain('PRIVATE KEY');
    const refused = await app.request(`/api${base}/channels/web/deliveries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        name: 'Other',
        method: 'google_merchant',
        format: 'google_merchant',
        secret: 'not json',
        merchant: {
          merchant_id: '42',
          data_source: 'accounts/42/dataSources/7',
          content_language: 'en',
          feed_label: 'DE'
        }
      })
    });
    expect(refused.status).toBe(400);
  });

  it('shows what Google refuses for a record, and sends the rest', async () => {
    fake.refused.set(first, [{ field: 'productAttributes.title', description: 'Title too long' }]);
    const result = await deliver();
    expect(result).toMatchObject({ status: 'succeeded', records: 1, rejected_records: 1 });
    expect(await db.deliveries.listRejections(result.id, 10, 0)).toEqual([
      {
        entity_id: first,
        field: 'productAttributes.title',
        reason: { code: 'refused', message: 'Title too long' }
      }
    ]);
    expect([...fake.products.keys()]).toEqual([`en~DE~${second}`]);
  });

  it('fails the delivery when Google refuses everything', async () => {
    fake.refused.set('*', [{ field: '', description: 'Nope' }]);
    await expect(deliver()).rejects.toThrow('No records passed delivery validation');
    const [latest] = await db.deliveries.listRuns(targetId, 1);
    expect(latest).toMatchObject({
      status: 'failed',
      error: 'No records passed delivery validation',
      rejected_records: 2
    });
    expect(await db.deliveries.listRejections(latest!.id, 10, 0)).toHaveLength(2);
  });

  it('holds back what Google would require of a product, before asking it', async () => {
    await setValue(second, ids.availability!, 'maybe');
    const result = await deliver();
    expect(result).toMatchObject({ status: 'succeeded', records: 1, rejected_records: 1 });
    expect(await db.deliveries.listRejections(result.id, 10, 0)).toEqual([
      { entity_id: second, field: 'availability', reason: { code: 'allowed_values' } }
    ]);
    expect(sent()).toEqual([`POST ${first}`]);
  });

  it('deletes the product of an archived record', async () => {
    await deliver();
    await call('POST', `${base}/entities/${first}/archive`, {
      reason: 'discontinued',
      when: 'now'
    });
    await deliver(false);
    expect(sent()).toEqual([`DELETE ${first}`]);
    expect([...fake.products.keys()]).toEqual([`en~DE~${second}`]);
  });

  it('takes no release while it follows live data', async () => {
    const response = await app.request(`/api${base}/channels/web/deliveries/${targetId}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ release_id: randomUUID() })
    });
    expect(response.status).toBe(400);
  });
});

describe('Merchant Center status', () => {
  it('rejects a record for what Google disapproves, until it clears', async () => {
    const result = await deliver();
    fake.statuses.set(first, disapproved).set(second, approved);
    expect(await poll()).toEqual({ checked: 2 });

    expect(await rejectionsOf(first)).toMatchObject([
      { field: ids.image_link, code: 'image_link_broken', reason: 'image_link: Broken image' }
    ]);
    expect(await itemOf(second)).toMatchObject({ status: 'accepted', issues: [] });
    expect(await latestRun()).toMatchObject({
      id: result.id,
      status: 'succeeded',
      records: 2,
      rejected_records: 1
    });
    expect(
      await call('GET', `${base}/channels/web/deliveries/${targetId}/runs/${result.id}/rejections`)
    ).toEqual({
      items: [processing(first)],
      next_offset: null
    });
    expect(await call('GET', `${base}/entities/${first}/merchant`)).toMatchObject([
      {
        target_name: 'Merchant Center',
        offer_id: first,
        status: 'issues',
        issues: [{ attribute: 'image_link', message: 'Broken image', countries: ['AT', 'DE'] }]
      }
    ]);

    fake.statuses.set(first, approved);
    await poll();
    expect(await rejectionsOf(first)).toEqual([]);
    expect(await itemOf(first)).toMatchObject({
      status: 'accepted',
      issues: [],
      rejection_ids: []
    });
    expect(await latestRun()).toMatchObject({ rejected_records: 0 });
    expect(await db.deliveries.listRejections(result.id, 10, 0)).toEqual([]);
  });

  it('rejects nothing for warnings, or while Google is not done', async () => {
    await deliver();
    fake.statuses.set(first, {
      destinationStatuses: [{ pendingCountries: ['DE'] }],
      itemLevelIssues: [problem({ severity: 'DEMOTED' })]
    });
    expect(await poll()).toEqual({ checked: 1 });
    expect(await itemOf(first)).toMatchObject({
      status: 'sent',
      issues: [{ severity: 'DEMOTED' }]
    });
    expect(await itemOf(second)).toMatchObject({ status: 'sent', checked_at: null });
    expect(await rejectionsOf(first)).toEqual([]);
    expect(await latestRun()).toMatchObject({ rejected_records: 0 });
  });

  it('does not bring back a rejection that was dismissed', async () => {
    await deliver();
    fake.statuses.set(first, disapproved);
    await poll();
    const [open] = await rejectionsOf(first);
    await db.rejections.deleteRejection('default', open!.id);
    await poll();
    expect(await rejectionsOf(first)).toEqual([]);
  });

  it('reports on the delivery that sent the product last', async () => {
    const before = await deliver();
    fake.statuses.set(first, disapproved);
    await poll();
    const after = await deliver();
    expect(await itemOf(first)).toMatchObject({ status: 'issues', run_id: after.id });
    expect(await rejectionsOf(first)).toHaveLength(1);
    await poll();
    expect(await db.deliveries.listRejections(after.id, 10, 0)).toEqual([processing(first)]);
    fake.statuses.set(first, approved);
    await poll();
    expect(await db.deliveries.listRejections(after.id, 10, 0)).toEqual([]);
    expect(await db.deliveries.listRejections(before.id, 10, 0)).toEqual([processing(first)]);
  });

  it('keeps what else a report holds', async () => {
    fake.refused.set(first, [{ field: 'productAttributes.title', description: 'Too long' }]);
    const result = await deliver();
    const refused = await db.deliveries.listRejections(result.id, 10, 0);
    expect(refused).toHaveLength(1);
    fake.statuses.set('*', disapproved);
    await poll();
    expect(await latestRun()).toMatchObject({ rejected_records: 2 });
    fake.statuses.set('*', approved);
    await poll();
    expect(await latestRun()).toMatchObject({ rejected_records: 1 });
    expect(await db.deliveries.listRejections(result.id, 10, 0)).toEqual(refused);
  });

  it('leaves a product that is sent again meanwhile', async () => {
    await deliver();
    fake.statuses.set('*', disapproved);
    fake.paging.size = 10;
    fake.hooks.onList = async () => {
      const item = await itemOf(first);
      await db.deliveries.saveMerchantItem({ ...item, sent_at: new Date(Date.now() + 1000) });
    };
    await poll();
    expect(await itemOf(first)).toMatchObject({ status: 'sent', checked_at: null });
    expect(await itemOf(second)).toMatchObject({ status: 'issues' });
  });

  it('tells those who watch the channel once for a page of products', async () => {
    const user = (await db.auth.getUserByUsername('admin'))!;
    await db.releases.setWatch('default', 'web', user.id, true);
    await deliver();
    fake.statuses.set('*', disapproved);
    fake.paging.size = 10;
    await poll();
    await poll();
    const { items } = (await call('GET', `${base}/notifications`)) as {
      items: { kind: string }[];
    };
    expect(items.filter(item => item.kind === 'channel.rejected')).toHaveLength(1);
  });

  it('clears the rejections of a product it deletes', async () => {
    await deliver();
    fake.statuses.set(first, disapproved);
    await poll();
    await call('POST', `${base}/entities/${first}/archive`, {
      reason: 'discontinued',
      when: 'now'
    });
    await deliver(false);
    expect(await rejectionsOf(first)).toEqual([]);
    expect(await itemOf(first)).toMatchObject({ status: 'deleted', issues: [], rejection_ids: [] });
  });

  it('is scheduled when the target is saved or delivers, and until it is deleted', async () => {
    const schedule = () => db.jobs.getScheduleByName(merchantStatusScheduleName(targetId));
    const created = await schedule();
    expect(created).toMatchObject({ payload: { target_id: targetId }, enabled: true });
    await db.jobs.deleteSchedule(created!.id);
    await deliver();
    expect(await schedule()).not.toBeNull();
    await call('DELETE', `${base}/channels/web/deliveries/${targetId}`);
    expect(await schedule()).toBeNull();
  });
});

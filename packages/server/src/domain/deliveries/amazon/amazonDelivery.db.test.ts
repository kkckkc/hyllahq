import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../app';
import { argon2PasswordHasher } from '../../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../../auth/jwtTokenService';
import { loadServerConfig } from '../../../config';
import { seededTestDatabase } from '../../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../../db/database';
import { createAdminUser } from '../../auth/createAdminUser';
import * as channelExport from '../../channels/channelExport';
import type { JobContext, JobDefinition } from '../../jobs/jobDefinition';
import { triggerSchedule } from '../../jobs/scheduling';
import { createDeliveryJob } from '../deliveryJob';
import { createFastPathJob } from '../fastPathJob';
import { createAmazonStatusJob } from './amazonStatusJob';
import { previewAmazonTarget } from './amazonVerification';
import { startFakeSpApi } from './testing/fakeSpApi';

const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let fake: Awaited<ReturnType<typeof startFakeSpApi>>;
let config: ReturnType<typeof loadServerConfig>;
let cookie: string;
let targetId: string;
let model: string;
let red: string;
let blue: string;
const ids = {} as Record<'name' | 'sku' | 'color' | 'price' | 'stock', string>;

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

const askAmazon = () =>
  run(createAmazonStatusJob(db, config), randomUUID(), { target_id: targetId });

const sent = () => fake.calls.map(item => `${item.method} ${item.sku}`);

const rejectionsOf = (entity: string) => db.rejections.listRejections('default', [entity], 'web');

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
  for (const [code, type] of [
    ['name', 'text'],
    ['sku', 'text'],
    ['color', 'text'],
    ['price', 'price'],
    ['stock', 'number']
  ] as const) {
    const created = (await call('POST', `${base}/attributes`, {
      code,
      label: code,
      type,
      config: {},
      group_ids: [groupId]
    })) as { id: string };
    ids[code] = created.id;
  }
  const entity = async (parent: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  model = await entity(null);
  red = await entity(model);
  blue = await entity(model);
  await setValue(model, ids.name, 'Suitcase');
  await setValue(model, ids.sku, 'BAG');
  for (const [id, color] of [
    [red, 'Red'],
    [blue, 'Blue']
  ] as const) {
    await setValue(id, ids.sku, `BAG-${color}`);
    await setValue(id, ids.color, color);
    await setValue(id, ids.price, [{ amount: '10.00', currency: 'EUR' }]);
    await setValue(id, ids.stock, 4);
  }

  const column = (attribute: string, field: string) => ({
    attribute,
    source: { type: 'field', field }
  });
  const target = (await call('POST', `${base}/channels/web/deliveries`, {
    name: 'Amazon',
    method: 'amazon',
    format: 'amazon_listings',
    locale: 'en',
    secret: JSON.stringify({ client_secret: 'secret', refresh_token: 'refresh' }),
    amazon: {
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
          columns: [column('item_name', ids.name), column('color', ids.color)]
        }
      ]
    }
  })) as { id: string };
  targetId = target.id;
});

beforeEach(async () => {
  fake = await startFakeSpApi();
  config = loadServerConfig({
    JWT_SECRET: 'x'.repeat(32),
    AI_ENCRYPTION_KEY: 'k'.repeat(32),
    AMAZON_SP_API_URL: fake.url
  });
  db = await createDatabase();
  app = createApplication();
});

afterEach(async () => {
  await db.core.close();
  await fake.close();
});

describe('Amazon delivery', () => {
  it('lists a family as parent and variants, then sends only what changed', async () => {
    expect(await deliver()).toMatchObject({ status: 'succeeded', records: 3, error: null });
    const position = await db.events.headSequence('default');
    expect(await db.deliveries.latestRun(targetId, false)).toMatchObject({
      history_sequence: position
    });
    expect(sent()[0]).toBe('PUT BAG');
    expect(sent().toSorted()).toEqual(['PUT BAG', 'PUT BAG-Blue', 'PUT BAG-Red']);
    expect(fake.listings.get('BAG')).toMatchObject({ parentage_level: [{ value: 'parent' }] });
    expect(fake.listings.get('BAG')).not.toHaveProperty('purchasable_offer');
    expect(fake.listings.get('BAG-Red')).toMatchObject({
      item_name: [{ value: 'Suitcase', language_tag: 'de_DE' }],
      color: [{ value: 'Red' }],
      child_parent_sku_relationship: [{ parent_sku: 'BAG' }],
      purchasable_offer: [{ currency: 'EUR', our_price: [{ schedule: [{ value_with_tax: 10 }] }] }],
      fulfillment_availability: [{ fulfillment_channel_code: 'DEFAULT', quantity: 4 }]
    });

    await deliver();
    expect(sent()).toEqual([]);

    await setValue(red, ids.stock, 1);
    expect(await deliver()).toMatchObject({ records: 1 });
    expect(sent()).toEqual(['PATCH BAG-Red']);
    expect(fake.listings.get('BAG-Red')).toMatchObject({
      fulfillment_availability: [{ quantity: 1 }]
    });
  });

  it('shows what Amazon refuses on the attribute, until it is accepted', async () => {
    fake.refused.set('BAG-Red', [
      { code: '90', message: 'Bad colour', severity: 'ERROR', attributeNames: ['color'] }
    ]);
    await deliver();
    expect(await rejectionsOf(red)).toMatchObject([
      { field: ids.color, code: '90', reason: 'color: Bad colour' }
    ]);

    fake.refused.clear();
    await deliver();
    expect(sent()).toEqual(['PUT BAG-Red']);
    expect(await rejectionsOf(red)).toEqual([]);
  });

  it('previews the listings without listing or storing them', async () => {
    fake.refused.set('BAG-Red', [
      { code: '90', message: 'Bad colour', severity: 'ERROR', attributeNames: ['color'] }
    ]);
    const { previews, total } = await previewAmazonTarget(db, config, { targetId, limit: 20 });
    expect(total).toBe(3);
    expect(previews.find(item => item.sku === 'BAG-Red')).toMatchObject({
      valid: false,
      parentSku: 'BAG',
      issues: [{ code: '90', attributes: ['color'] }]
    });
    expect(previews.find(item => item.sku === 'BAG-Blue')).toMatchObject({ valid: true });
    expect(fake.calls.every(item => item.mode === 'VALIDATION_PREVIEW')).toBe(true);
    expect(fake.listings.size).toBe(0);
    expect(await db.deliveries.listAmazonItems(targetId)).toEqual([]);
    expect(await rejectionsOf(red)).toEqual([]);
  });

  it('asks Amazon what it found afterwards', async () => {
    await deliver();
    fake.later.set('BAG-Blue', [
      { code: '1', message: 'No image', severity: 'ERROR', attributeNames: ['item_name'] },
      { code: '2', message: 'Short title', severity: 'WARNING', attributeNames: ['item_name'] }
    ]);
    await askAmazon();
    expect(await rejectionsOf(blue)).toMatchObject([{ field: ids.name, code: '1' }]);
    const statuses = (await call('GET', `${base}/entities/${model}/amazon`)) as {
      sku: string;
      status: string;
      asin: string;
      issues: unknown[];
    }[];
    expect(statuses.find(item => item.sku === 'BAG-Blue')).toMatchObject({
      status: 'issues',
      asin: 'B-BAG-Blue',
      issues: [{ severity: 'ERROR' }, { severity: 'WARNING' }]
    });
    expect(statuses.find(item => item.sku === 'BAG-Red')).toMatchObject({ status: 'live' });

    fake.later.clear();
    await askAmazon();
    expect(await rejectionsOf(blue)).toEqual([]);
  });

  it('holds back what the product type does not take', async () => {
    await setValue(red, ids.name, 'A name that is far longer than the forty characters allowed');
    const result = await deliver();
    expect(result).toMatchObject({ status: 'succeeded', rejected_records: 1 });
    expect(await db.deliveries.listRejections(result.id, 10, 0)).toEqual([
      { entity_id: red, field: ids.name, reason: { code: 'max_length', limit: 40 } }
    ]);
    expect(sent().toSorted()).toEqual(['PUT BAG', 'PUT BAG-Blue']);
  });

  it('deletes the listings of archived records, the parent last', async () => {
    await deliver();
    await call('POST', `${base}/entities/${model}/archive`, {
      reason: 'discontinued',
      when: 'now'
    });
    await deliver(false);
    expect(sent()).toHaveLength(3);
    expect(sent().at(-1)).toBe('DELETE BAG');
    expect(fake.listings.size).toBe(0);
  });

  it('tells which product types there are and what they take', async () => {
    const path = `${base}/channels/web/deliveries/${targetId}/amazon/product-types`;
    expect(await call('GET', `${path}?keywords=bag`)).toEqual([
      { name: 'LUGGAGE', display_name: 'Luggage' }
    ]);
    expect(await call('GET', `${path}/LUGGAGE`)).toMatchObject({
      variation_themes: ['COLOR'],
      attributes: expect.arrayContaining([
        expect.objectContaining({ name: 'item_name', required: true, paths: ['item_name'] })
      ])
    });
  });
});

describe('Amazon price and stock updates', () => {
  const targetPath = () => `${base}/channels/web/deliveries/${targetId}`;

  const turnOn = (fields = [ids.price, ids.stock]) =>
    call('PATCH', targetPath(), { fast_path: { fields } });

  /** Runs the fast path as its schedule does. */
  const update = async (limit?: number) => {
    fake.calls.length = 0;
    const schedule = await db.jobs.getScheduleByName(`delivery-fast:${targetId}`);
    const job = (await triggerSchedule(db, schedule!.id))!;
    try {
      return await run(createFastPathJob(db, config, undefined, limit), job.id, {
        target_id: targetId
      });
    } finally {
      // Out of the way of the next one
      await db.jobs.cancelQueuedRun(job.id, new Date());
    }
  };

  const itemOf = async (entity: string) =>
    (await db.deliveries.listAmazonItems(targetId)).find(item => item.entity_id === entity)!;

  it('patches the changed stock only, once a full delivery was sent', async () => {
    await turnOn();
    expect(await update()).toMatchObject({ skipped: expect.any(String) });
    await deliver();
    expect(await update()).toEqual({ records: 0 });

    await setValue(red, ids.stock, 1);
    expect(await update()).toMatchObject({ records: 1 });
    expect(fake.calls).toMatchObject([
      {
        method: 'PATCH',
        sku: 'BAG-Red',
        body: { patches: [{ path: '/attributes/fulfillment_availability' }] }
      }
    ]);
    expect(await db.deliveries.latestRun(targetId, true)).toMatchObject({
      status: 'succeeded',
      records: 1
    });
    expect(await update()).toEqual({ records: 0 });

    // The full delivery knows what the update sent
    await deliver();
    expect(sent()).toEqual([]);
  });

  it('reads only the products that changed', async () => {
    await turnOn();
    await deliver();
    const exported = vi.spyOn(channelExport, 'exportChannel');
    try {
      await setValue(red, ids.stock, 1);
      await update();
      expect(exported.mock.calls.map(args => args[4])).toEqual([[model]]);
    } finally {
      exported.mockRestore();
    }
  });

  it('leaves other changes, and fields that are not chosen, to the full delivery', async () => {
    await turnOn([ids.stock]);
    await deliver();
    await setValue(blue, ids.color, 'Navy');
    await setValue(red, ids.price, [{ amount: '12.00', currency: 'EUR' }]);
    expect(await update()).toEqual({ records: 0 });
    await setValue(red, ids.stock, 1);
    await update();
    expect(sent()).toEqual(['PATCH BAG-Red']);
    expect(fake.listings.get('BAG-Red')).toMatchObject({
      purchasable_offer: [{ our_price: [{ schedule: [{ value_with_tax: 10 }] }] }],
      fulfillment_availability: [{ quantity: 1 }]
    });

    await deliver();
    expect(sent().toSorted()).toEqual(['PATCH BAG-Red', 'PUT BAG-Blue']);
    expect(fake.listings.get('BAG-Red')).toMatchObject({
      purchasable_offer: [{ our_price: [{ schedule: [{ value_with_tax: 12 }] }] }]
    });
  });

  it('keeps what Amazon found about the rest of the listing', async () => {
    await turnOn();
    await deliver();
    fake.later.set('BAG-Red', [
      { code: '1', message: 'No image', severity: 'ERROR', attributeNames: ['item_name'] }
    ]);
    await askAmazon();
    const asked = await itemOf(red);

    fake.refused.set('BAG-Red', [
      {
        code: '2',
        message: 'Too many',
        severity: 'ERROR',
        attributeNames: ['fulfillment_availability']
      }
    ]);
    await setValue(red, ids.stock, 9999);
    await update();
    const codes = async () => (await rejectionsOf(red)).map(item => item.code).toSorted();
    expect(await codes()).toEqual(['1', '2']);
    expect(await itemOf(red)).toMatchObject({
      status: 'invalid',
      asin: asked.asin,
      checked_at: asked.checked_at,
      content_hash: asked.content_hash
    });

    fake.refused.clear();
    await setValue(red, ids.stock, 5);
    await update();
    expect(await codes()).toEqual(['1']);
    expect(await itemOf(red)).toMatchObject({ status: 'accepted', issues: [{ code: '1' }] });
    await deliver();
    expect(sent()).toEqual([]);
  });

  it('goes on with the listings that one run leaves', async () => {
    await turnOn();
    await deliver();
    await setValue(red, ids.stock, 1);
    await setValue(blue, ids.stock, 1);
    expect(await update(1)).toMatchObject({ records: 1 });
    const first = sent();
    expect(await update(1)).toMatchObject({ records: 1 });
    expect([...first, ...sent()].toSorted()).toEqual(['PATCH BAG-Blue', 'PATCH BAG-Red']);
    expect(await update(1)).toEqual({ records: 0 });
  });

  it('finds a change made while a full delivery was sent', async () => {
    await turnOn();
    const original = channelExport.exportChannel;
    const exported = vi
      .spyOn(channelExport, 'exportChannel')
      .mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        await setValue(red, ids.stock, 2);
        return result;
      });
    try {
      await deliver();
    } finally {
      exported.mockRestore();
    }
    await update();
    expect(sent()).toEqual(['PATCH BAG-Red']);
  });

  it('takes only the price and stock of the target', async () => {
    for (const fast_path of [
      { fields: [ids.name] },
      { fields: [ids.stock], key_fields: [ids.sku] }
    ]) {
      const response = await app.request(`/api${targetPath()}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ fast_path })
      });
      expect(response.status).toBe(400);
    }
  });
});

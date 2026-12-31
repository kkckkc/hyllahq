import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const deliveries = `${base}/channels/web/deliveries`;
type Update = { operation: string; entity_id: string; values: Record<string, unknown> };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let stock: string;
let chair: string;
let red: string;
let blue: string;
let lamp: string;
let sent: unknown[];
let onSend: () => Promise<void>;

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

const post = <T>(path: string, body: unknown) => json<T>(call('POST', path, body));

const set = (id: string, attribute: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/*/*/*`, { value }));

const runJobs = async (now?: () => Date) => {
  const senders = {
    ...defaultSenders,
    http: async ({ file }: { file: { bytes: Buffer } }) => {
      await onSend();
      sent.push(JSON.parse(file.bytes.toString('utf8')));
    }
  };
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config, senders),
      createFastPathJob(db, config, senders),
      createLiveDeliveryJob(db),
      createReleaseJob(db)
    ],
    id: 'fast-worker',
    name: 'Fast worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000,
    ...(now ? { now } : {})
  });
  for (let pass = 0; pass < 3; pass++) {
    await server.poll();
    await server.idle();
  }
};

const newTarget = (overrides: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(deliveries, {
    name: 'Shop',
    method: 'http',
    config: { url: 'https://example.com/receive' },
    secret: 'delivery-signing-secret',
    fast_path: { fields: [stock], key_fields: [] },
    ...overrides
  });

const deliver = async (target: DeliveryTarget, body = {}) => {
  await post(`${deliveries}/${target.id}/run`, body);
  await runJobs();
};

/** Runs the schedule of the fast path, and returns the updates it sent. */
const update = async (target: DeliveryTarget) => {
  sent = [];
  const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  await runJobs();
  return (sent as { operations: Update[] }[]).flatMap(file => file.operations);
};

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${deliveries}/${target.id}/runs`));

beforeEach(async () => {
  sent = [];
  onSend = async () => undefined;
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
    syndication_level: 1
  });
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  const attribute = async (code: string, type: string, settings = {}) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type,
        config: settings,
        group_ids: [group.id]
      })
    ).id;
  name = await attribute('name', 'text');
  stock = await attribute('stock', 'number');
  const colour = await attribute('colour', 'select', {
    options: [
      { code: 'red', label: 'Red' },
      { code: 'blue', label: 'Blue' }
    ]
  });
  const type = await post<{ id: string; default_family_id: string }>(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  const definition = await post<{ id: string }>(
    `${base}/families/${type.default_family_id}/variant-definitions`,
    { code: 'colours', label: 'Colours', levels: [{ axes: [colour], attributes: [] }] }
  );
  const create = async (body: Record<string, unknown>) =>
    (
      await post<{ id: string }>(`${base}/entities`, {
        entity_type_id: type.id,
        status: 'active',
        ...body
      })
    ).id;
  chair = await create({ variant_definition_id: definition.id });
  await set(chair, name, 'Chair');
  await set(chair, stock, 1);
  red = await create({ parent_id: chair, axis_values: { [colour]: 'red' } });
  blue = await create({ parent_id: chair, axis_values: { [colour]: 'blue' } });
  lamp = await create({});
  await set(lamp, name, 'Lamp');
  await set(lamp, stock, 7);
});

afterEach(async () => {
  await db.core.close();
});

it('sends only the records whose stock changed, once', async () => {
  const target = await newTarget();
  expect(await update(target)).toEqual([]);
  await deliver(target);

  await set(lamp, name, 'Desk lamp');
  expect(await update(target)).toEqual([]);
  expect(await runsOf(target)).toHaveLength(1);

  await set(lamp, stock, 6);
  expect(await update(target)).toEqual([
    { operation: 'update', entity_id: lamp, values: { stock: 6 } }
  ]);
  expect(await update(target)).toEqual([]);
  expect(await runsOf(target)).toMatchObject([
    { fast_path: true, status: 'succeeded', records: 1 },
    { fast_path: false }
  ]);
  const [shown] = await json<DeliveryTarget[]>(call('GET', deliveries));
  expect(shown).toMatchObject({ last_run: { records: 3 }, last_fast_run: { records: 1 } });
});

it('leaves the version a record was delivered in as it was', async () => {
  const target = await newTarget();
  const positionOf = async () =>
    (await db.listings.listed(target.id)).find(listing => listing.entity_id === lamp)!
      .history_sequence;
  const delivered = await db.events.headSequence('default');
  await deliver(target);
  expect(await positionOf()).toBe(delivered);

  await set(lamp, name, 'Desk lamp');
  await set(lamp, stock, 6);
  const updated = await db.events.headSequence('default');
  expect(updated).toBeGreaterThan(delivered);
  expect(await update(target)).toHaveLength(1);
  expect(await positionOf()).toBe(delivered);
  expect(await db.deliveries.latestRun(target.id, true)).toMatchObject({
    history_sequence: updated
  });
});

it('sends variants what they inherit, and everything that a mapping changes', async () => {
  const target = await newTarget();
  await deliver(target);
  await set(chair, stock, 2);
  expect((await update(target)).map(item => item.entity_id).sort()).toEqual([red, blue].sort());

  // The target follows the name, under which it was sent nothing yet
  await json(
    call('PATCH', `${base}/channels/web`, {
      attribute_mappings: [{ attribute_id: stock, target_field: 'quantity' }]
    })
  );
  const updates = await update(target);
  expect(updates).toHaveLength(3);
  expect(updates.every(item => typeof item.values['quantity'] === 'number')).toBe(true);
  expect(await update(target)).toEqual([]);
});

it('has a full delivery come first when the channel gives the name of a field to another', async () => {
  const target = await newTarget({
    live: { recurrence: { type: 'daily', timeUtc: '04:00' } }
  });
  const live = (await db.liveDeliveries.getDeliveryOfTarget(target.id))!;
  const deliverLive = async () => {
    sent = [];
    await triggerSchedule(db, (await db.jobs.getScheduleByName(`live-delivery:${live.id}`))!.id);
    await runJobs();
    return sent as { entity_id: string; values: Record<string, unknown> }[][];
  };
  await deliverLive();
  expect(await deliverLive()).toEqual([]);
  expect(await db.deliveries.latestRun(target.id, false)).toMatchObject({ reason: 'unchanged' });

  await json(
    call('PATCH', `${base}/channels/web`, {
      attribute_mappings: [{ attribute_id: name, target_field: 'stock' }]
    })
  );
  expect(await db.deliveries.getBaseline(target.id)).toBeNull();
  expect((await db.listings.listed(target.id)).map(({ layout }) => layout)).toEqual([
    null,
    null,
    null
  ]);
  await set(lamp, stock, 6);
  expect(await update(target)).toEqual([]);
  const [file] = await deliverLive();
  expect(file).toContainEqual(
    expect.objectContaining({ entity_id: lamp, values: { stock: 'Lamp', stock_2: 6 } })
  );
  const exported = await json(call('GET', `${base}/channels/web/export`));
  expect(exported).toEqual(file);
  await set(lamp, stock, 5);
  expect(await update(target)).toMatchObject([{ entity_id: lamp, values: { stock_2: 5 } }]);
});

it('sends what failed again with the next run', async () => {
  const target = await newTarget();
  await deliver(target);
  await set(lamp, stock, 6);
  onSend = () => Promise.reject(new Error('Down, says delivery-signing-secret'));
  await update(target);
  expect((await runsOf(target))[0]).toMatchObject({
    fast_path: true,
    status: 'failed',
    error: 'Down, says ***'
  });
  onSend = async () => undefined;
  expect(await update(target)).toMatchObject([{ entity_id: lamp, values: { stock: 6 } }]);
});

it('finds a change made while a full delivery was sent', async () => {
  const target = await newTarget();
  onSend = async () => {
    onSend = async () => undefined;
    await set(lamp, stock, 5);
  };
  await deliver(target);
  expect(await update(target)).toMatchObject([{ entity_id: lamp, values: { stock: 5 } }]);
});

it('holds back values that break a rule, until they change', async () => {
  const target = await newTarget({
    validation_rules: [
      { field: stock, required: true },
      { field: 'unknown', required: false, type: 'string' }
    ]
  });
  await deliver(target);
  await json(call('DELETE', `${base}/entities/${lamp}/values/${stock}/*/*/*`));
  expect(await update(target)).toEqual([]);
  expect((await runsOf(target))[0]).toMatchObject({ status: 'failed', rejected_records: 1 });
  expect(await update(target)).toEqual([]);
  expect(await runsOf(target)).toHaveLength(2);
  await set(lamp, stock, 3);
  expect(await update(target)).toMatchObject([{ entity_id: lamp, values: { stock: 3 } }]);
});

it('follows a release that holds an older stock with the current one', async () => {
  const target = await newTarget();
  // As one from before what targets follow was chosen, which takes both
  const stored = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({ ...stored, follows: null });
  await deliver(target);
  const [{ id: typeId }] = await json<[{ id: string }]>(call('GET', `${base}/entity-types`));
  const release = await post<{ id: string }>(`${base}/channels/web/releases`, {
    name: 'Spring',
    locale: '',
    selection: { mode: 'ids', entity_type_id: typeId, ids: [lamp] }
  });
  await runJobs();
  await set(lamp, stock, 6);
  expect(await update(target)).toHaveLength(1);
  await deliver(target, { release_id: release.id });
  expect(await update(target)).toMatchObject([{ entity_id: lamp, values: { stock: 6 } }]);

  // A target that only follows releases gets the current stock too, and still holds the release
  const released = await newTarget({ name: 'Released', follows: 'releases' });
  await deliver(released, { release_id: release.id });
  expect(await update(released)).toMatchObject([{ entity_id: lamp, values: { stock: 6 } }]);
  expect(await db.listings.listed(released.id)).toMatchObject([
    { entity_id: lamp, release_id: release.id }
  ]);
});

it('makes a scheduled delivery wait for an update, not skip its time', async () => {
  const target = await newTarget({
    live: { recurrence: { type: 'daily', timeUtc: '04:00' } }
  });
  await deliver(target);
  await set(lamp, stock, 6);
  const run = (await db.deliveries.latestRun(target.id, false))!;
  const underway = { ...run, id: crypto.randomUUID(), job_run_id: null, fast_path: true };
  await db.deliveries.createRun({ ...underway, status: 'running', finished_at: null });
  const live = (await db.liveDeliveries.getDeliveryOfTarget(target.id))!;
  await triggerSchedule(db, (await db.jobs.getScheduleByName(`live-delivery:${live.id}`))!.id);
  await runJobs();
  expect(await db.deliveries.latestRun(target.id, false)).toMatchObject({ status: 'queued' });

  await db.deliveries.updateRun({ ...underway, status: 'succeeded' });
  await runJobs(() => new Date(Date.now() + 61_000));
  expect(await db.deliveries.latestRun(target.id, false)).toMatchObject({
    trigger_kind: 'schedule',
    status: 'succeeded'
  });
});

it('waits for a full delivery to a new destination', async () => {
  const target = await newTarget();
  await deliver(target);
  await set(lamp, stock, 6);
  await json(
    call('PATCH', `${deliveries}/${target.id}`, {
      config: { url: 'https://example.com/other' },
      secret: 'another-signing-secret'
    })
  );
  expect(await update(target)).toEqual([]);
  await deliver(target);
  await set(lamp, stock, 5);
  expect(await update(target)).toHaveLength(1);
});

it('refuses a fast path the target cannot send', async () => {
  const body = {
    name: 'Other',
    config: { url: 'https://example.com/receive' },
    secret: 'delivery-signing-secret',
    fast_path: { fields: [stock] }
  };
  const refused = [
    { ...body, method: 'file', secret: undefined },
    { ...body, method: 'http', format: 'google_xml' },
    {
      ...body,
      method: 'http',
      output_template: [{ name: 'id', source: { type: 'entity_id' } }]
    }
  ];
  for (const input of refused) {
    expect((await call('POST', deliveries, input)).status).toBe(400);
  }
  const target = await newTarget();
  const tracked = await call('PATCH', `${deliveries}/${target.id}`, { rollback: 'track' });
  expect(tracked.status).toBe(200);
  expect((await call('DELETE', `${deliveries}/${target.id}`)).status).toBe(200);
  expect(await db.jobs.getScheduleByName(`delivery-fast:${target.id}`)).toBeNull();
});

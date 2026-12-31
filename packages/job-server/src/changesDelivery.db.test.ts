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
import { DeliveryError } from '@hyllahq/server/domain/deliveries/deliveryErrors';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const deliveries = `${base}/channels/web/deliveries`;
type Operation = {
  operation: string;
  entity_id: string;
  redirect_url?: string | null;
  record?: { values: Record<string, unknown> };
};
type Changes = { type: string; delivery_id: string; operations: Operation[] };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let stock: string;
let chair: string;
let red: string;
let blue: string;
let lamp: string;
let typeId: string;
let sent: Changes[];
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
      createLiveDeliveryJob(db),
      createReleaseJob(db)
    ],
    id: 'changes-worker',
    name: 'Changes worker',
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
    send: 'changes',
    ...overrides
  });

/** Delivers to the target, and returns the files it was sent. */
const deliver = async (target: DeliveryTarget, body = {}) => {
  sent = [];
  await post(`${deliveries}/${target.id}/run`, body);
  await runJobs();
  return sent;
};

/** What a file holds, in short. */
const inShort = (files: Changes[]) =>
  files.map(({ type, operations }) => [
    type,
    ...operations.map(({ operation, entity_id }) => `${operation} ${entity_id}`).toSorted()
  ]);

const upsert = (...ids: string[]) => ids.map(id => `upsert ${id}`).toSorted();
const unpublish = (...ids: string[]) => ids.map(id => `unpublish ${id}`).toSorted();

const patch = (target: DeliveryTarget, body: unknown) =>
  json<DeliveryTarget>(call('PATCH', `${deliveries}/${target.id}`, body));

const archive = (id: string, more = {}) =>
  json(call('POST', `${base}/entities/${id}/archive`, { reason: 'discontinued', ...more }));

/** Kept up to date with the products that have one of the words. */
const live = (words: string[], more = {}) => ({
  recurrence: { type: 'interval', minutes: 5 },
  selection: {
    entity_type_id: typeId,
    record_filter: {
      match: 'any',
      conditions: words.map(text => ({ field: 'text', text }))
    }
  },
  ...more
});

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
  typeId = type.id;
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

it('sends everything once, and then only records the target receives otherwise', async () => {
  const target = await newTarget({
    output_template: [{ name: 'title', source: { type: 'field', field: name } }]
  });
  expect(inShort(await deliver(target))).toEqual([['full', ...upsert(red, blue, lamp)]]);
  expect(await deliver(target)).toEqual([]);

  await set(lamp, stock, 6);
  expect(await deliver(target)).toEqual([]);
  await set(lamp, name, 'Desk lamp');
  const [file] = await deliver(target);
  expect(file).toMatchObject({
    type: 'changes',
    operations: [{ operation: 'upsert', entity_id: lamp, record: { title: 'Desk lamp' } }]
  });
  const [run, ...earlier] = await runsOf(target);
  expect(file!.delivery_id).toBe(run!.id);
  expect(run).toMatchObject({ content: 'changes', records: 1, removed_records: 0 });
  expect(earlier).toMatchObject([
    { status: 'skipped', reason: 'unchanged' },
    { status: 'skipped', reason: 'unchanged' },
    { content: 'full', records: 3 }
  ]);
});

it('sends every variant what it inherits, and new records', async () => {
  const target = await newTarget();
  await deliver(target);
  await set(chair, stock, 2);
  const sofa = (
    await post<{ id: string }>(`${base}/entities`, { entity_type_id: typeId, status: 'active' })
  ).id;
  expect(inShort(await deliver(target))).toEqual([['changes', ...upsert(red, blue, sofa)]]);
});

it('takes off what is archived in the file with the changes, or at once', async () => {
  const target = await newTarget();
  await deliver(target);
  await archive(red, { redirect_url: 'https://example.com/new' });
  await set(lamp, stock, 6);
  const files = await deliver(target);
  expect(inShort(files)).toEqual([['changes', ...unpublish(red), ...upsert(lamp)]]);
  expect(files[0]!.operations.at(-1)).toEqual({
    operation: 'unpublish',
    entity_id: red,
    redirect_url: 'https://example.com/new'
  });
  expect((await runsOf(target))[0]).toMatchObject({ records: 1, removed_records: 1 });

  sent = [];
  await archive(lamp, { when: 'now' });
  await runJobs();
  expect(inShort(sent)).toEqual([['changes', ...unpublish(lamp)]]);
  expect((await runsOf(target))[0]).toMatchObject({
    delist: true,
    content: 'changes',
    records: 0,
    removed_records: 1
  });
  expect(await deliver(target)).toEqual([]);
});

it('replaces a product by its variants', async () => {
  await json(call('PATCH', `${base}/channels/web`, { syndication_level: 0 }));
  const target = await newTarget();
  expect(inShort(await deliver(target))).toEqual([['full', ...upsert(chair, lamp)]]);
  await json(call('PATCH', `${base}/channels/web`, { syndication_level: 1 }));
  const [file] = inShort(await deliver(target));
  expect(file).toEqual(expect.arrayContaining(upsert(red, blue)));
});

it('takes off what no longer matches, or leaves it there', async () => {
  const removing = await newTarget({ live: live(['Chair', 'Lamp']) });
  const keeping = await newTarget({
    name: 'Keeps',
    live: live(['Chair', 'Lamp'], { when_unmatched: 'keep' })
  });
  for (const target of [removing, keeping]) await deliver(target);
  await set(lamp, name, 'Desk');
  await set(chair, stock, 3);
  expect(inShort(await deliver(removing))).toEqual([
    ['changes', ...unpublish(lamp), ...upsert(red, blue)]
  ]);
  expect(inShort(await deliver(keeping))).toEqual([['changes', ...upsert(red, blue)]]);
  expect(await deliver(removing)).toEqual([]);
  // The receiver replaces all it has, so what it keeps is in the file
  expect(inShort(await deliver(keeping, { everything: true }))).toEqual([
    ['full', ...upsert(red, blue, lamp)]
  ]);

  await set(lamp, name, 'Lamp');
  expect(inShort(await deliver(removing))).toEqual([['changes', ...upsert(lamp)]]);
  await set(chair, name, 'Stool');
  await set(lamp, name, 'Stool');
  expect(await deliver(removing)).toEqual([]);
  expect((await runsOf(removing))[0]).toMatchObject({ reason: 'no_matches' });
});

it('holds back records that break a rule until they pass', async () => {
  const target = await newTarget({ validation_rules: [{ field: stock, required: true }] });
  await json(call('DELETE', `${base}/entities/${lamp}/values/${stock}/*/*/*`));
  expect(inShort(await deliver(target))).toEqual([['full', ...upsert(red, blue)]]);
  await set(lamp, name, 'Desk lamp');
  expect(await deliver(target)).toEqual([]);
  expect((await runsOf(target))[0]).toMatchObject({ status: 'skipped', rejected_records: 1 });
  await set(lamp, stock, 3);
  expect(inShort(await deliver(target))).toEqual([['changes', ...upsert(lamp)]]);
});

it('sends again what may not have arrived, also when it is as it was', async () => {
  const target = await newTarget();
  await deliver(target);
  // The receiver takes the file, but its answer is lost
  onSend = () => Promise.reject(new DeliveryError('Lost', true));
  await set(lamp, stock, 6);
  await deliver(target);
  expect((await runsOf(target))[0]).toMatchObject({ status: 'failed', content: 'changes' });
  onSend = async () => undefined;
  await set(lamp, stock, 7);
  expect(inShort(await deliver(target))).toEqual([['changes', ...upsert(lamp)]]);
  expect(await deliver(target)).toEqual([]);
});

it('takes off a new record that may have arrived and is gone', async () => {
  const target = await newTarget();
  await deliver(target);
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  onSend = () => Promise.reject(new DeliveryError('Lost', true));
  await deliver(target);
  onSend = async () => undefined;
  await archive(id);
  expect(inShort(await deliver(target))).toEqual([['changes', ...unpublish(id)]]);
  expect(await deliver(target)).toEqual([]);
});

it('finds a change made while it was sending', async () => {
  const target = await newTarget();
  onSend = async () => {
    onSend = async () => undefined;
    await set(lamp, stock, 5);
  };
  await deliver(target);
  expect(inShort(await deliver(target))).toEqual([['changes', ...upsert(lamp)]]);
});

it('sends everything again when asked, until it has arrived', async () => {
  const target = await newTarget();
  await deliver(target);
  onSend = () => Promise.reject(new DeliveryError('Down', true));
  await deliver(target, { everything: true });
  onSend = async () => undefined;
  expect(inShort(await deliver(target))).toEqual([['full', ...upsert(red, blue, lamp)]]);
  expect(await deliver(target)).toEqual([]);
});

it('sends everything after changes that make earlier files of no use, and not after others', async () => {
  const target = await newTarget();
  const everything = [['full', ...upsert(red, blue, lamp)]];
  await deliver(target);
  await patch(target, { name: 'Renamed', validation_rules: [{ field: name, required: true }] });
  expect(await deliver(target)).toEqual([]);

  await patch(target, {
    config: { url: 'https://example.com/other' },
    secret: 'delivery-signing-secret'
  });
  expect(inShort(await deliver(target))).toEqual(everything);
  const mapped = (attribute_id: string) =>
    json(
      call('PATCH', `${base}/channels/web`, {
        attribute_mappings: [{ attribute_id, target_field: 'title' }]
      })
    );
  await mapped(name);
  expect(inShort(await deliver(target))).toEqual(everything);
  await patch(target, {
    output_template: [{ name: 'name', source: { type: 'field', field: 'title' } }]
  });
  expect(inShort(await deliver(target))).toEqual(everything);
  // Its own columns are called the same
  await json(
    call('PATCH', `${base}/channels/web`, {
      attribute_mappings: [{ attribute_id: name, target_field: 'heading' }]
    })
  );
  expect(await deliver(target)).toEqual([]);

  await patch(target, { send: 'everything' });
  await patch(target, { send: 'changes' });
  expect(inShort(await deliver(target))).toEqual(everything);
});

it('sends what changed during a pause of the target or the channel', async () => {
  const target = await newTarget({ live: live(['Chair', 'Lamp']) });
  const scheduled = async () => {
    sent = [];
    const { id } = (await db.liveDeliveries.getDeliveryOfTarget(target.id))!;
    await triggerSchedule(db, (await db.jobs.getScheduleByName(`live-delivery:${id}`))!.id);
    await runJobs();
    return sent;
  };
  await scheduled();
  await patch(target, { enabled: false });
  await set(lamp, stock, 6);
  await patch(target, { enabled: true });
  expect(inShort(await scheduled())).toEqual([['changes', ...upsert(lamp)]]);

  await json(call('POST', `${base}/channels/web/pause`, {}));
  await set(lamp, stock, 5);
  expect(await scheduled()).toEqual([]);
  await json(call('POST', `${base}/channels/web/resume`, {}));
  await runJobs();
  expect(inShort(sent)).toEqual([['changes', ...upsert(lamp)]]);
});

/** Kept up to date every night, and sent everything on the same or another schedule. */
const withFull = (more = {}) =>
  live(['Chair', 'Lamp'], {
    recurrence: { type: 'daily', timeUtc: '03:00' },
    full_recurrence: { type: 'daily', timeUtc: '03:00' },
    ...more
  });

const schedulesOf = async (target: DeliveryTarget) => {
  const { id } = (await db.liveDeliveries.getDeliveryOfTarget(target.id))!;
  return {
    changes: (await db.jobs.getScheduleByName(`live-delivery:${id}`))!,
    full: await db.jobs.getScheduleByName(`live-delivery-full:${id}`)
  };
};

/** Runs one of the schedules of the target, and returns the files that were sent. */
const runSchedule = async (target: DeliveryTarget, kind: 'changes' | 'full') => {
  sent = [];
  await triggerSchedule(db, (await schedulesOf(target))[kind]!.id);
  await runJobs();
  return sent;
};

const daysLater = (days: number) => () => new Date(Date.now() + days * 86_400_000);
const liveOf = async (target: DeliveryTarget) =>
  (await json<DeliveryTarget[]>(call('GET', deliveries))).find(({ id }) => id === target.id)!.live!;

it('sends everything on a schedule of its own, and counts changes from there', async () => {
  const target = await newTarget({ live: withFull() });
  expect(target.live).toMatchObject({
    full_recurrence: { type: 'daily', timeUtc: '03:00' },
    next_full_run_at: expect.any(String)
  });
  const everything = [['full', ...upsert(red, blue, lamp)]];
  expect(inShort(await runSchedule(target, 'changes'))).toEqual(everything);
  expect(await runSchedule(target, 'changes')).toEqual([]);
  expect(inShort(await runSchedule(target, 'full'))).toEqual(everything);
  await set(lamp, stock, 6);
  expect(inShort(await runSchedule(target, 'full'))).toEqual(everything);
  expect(await runSchedule(target, 'changes')).toEqual([]);
  await set(lamp, stock, 5);
  expect(inShort(await runSchedule(target, 'changes'))).toEqual([['changes', ...upsert(lamp)]]);
  expect((await runsOf(target)).map(run => run.content)).toEqual([
    'changes',
    'changes',
    'full',
    'full',
    'changes',
    'full'
  ]);

  // One that fails is made up for by the next delivery
  onSend = () => Promise.reject(new DeliveryError('Down', true));
  await runSchedule(target, 'full');
  onSend = async () => undefined;
  expect(inShort(await runSchedule(target, 'changes'))).toEqual(everything);
});

it.each(['changes', 'full'] as const)(
  'sends only the full delivery when both are due, with that of %s started first',
  async first => {
    const target = await newTarget({ live: withFull() });
    await deliver(target);
    await set(lamp, stock, 6);
    const schedule = (await schedulesOf(target))[first]!;
    await db.jobs.updateSchedule({ ...schedule, priority: 1 });
    sent = [];
    await runJobs(daysLater(2));
    await runJobs(daysLater(2));
    expect(inShort(sent)).toEqual([['full', ...upsert(red, blue, lamp)]]);
    expect(await runsOf(target)).toHaveLength(2);
  }
);

it.each([true, false])(
  'sends everything once a delivery that is underway ends, arrived: %s',
  async arrives => {
    const target = await newTarget({ live: withFull() });
    await deliver(target);
    await set(lamp, stock, 6);
    onSend = async () => {
      onSend = async () => undefined;
      await triggerSchedule(db, (await schedulesOf(target)).full!.id);
      await runJobs();
      if (!arrives) throw new DeliveryError('Lost', true);
    };
    sent = [];
    await runSchedule(target, 'changes');
    await runJobs();
    expect(inShort(sent)).toEqual([
      ...(arrives ? [['changes', ...upsert(lamp)]] : []),
      ['full', ...upsert(red, blue, lamp)]
    ]);
    expect(await runsOf(target)).toMatchObject([
      { status: 'succeeded', content: 'full', trigger: 'schedule' },
      { status: arrives ? 'succeeded' : 'failed', content: 'changes' },
      { content: 'full' }
    ]);
    expect(await runSchedule(target, 'changes')).toEqual([]);
  }
);

it('makes up for a full delivery that waited for one that was cancelled', async () => {
  const target = await newTarget({ live: withFull() });
  await deliver(target);
  await post(`${deliveries}/${target.id}/run`, {});
  const [underway] = await db.deliveries.listRuns(target.id, 1);
  await triggerSchedule(db, (await schedulesOf(target)).full!.id);
  // The delivery is kept from starting meanwhile
  const { claimRun } = db.jobs;
  db.jobs.claimRun = input =>
    claimRun.call(db.jobs, {
      ...input,
      jobTypes: input.jobTypes.filter(type => type === 'live-delivery.run')
    });
  await runJobs();
  db.jobs.claimRun = claimRun;
  expect(await db.liveDeliveries.getDeliveryOfTarget(target.id)).toMatchObject({ full_due: true });
  await db.jobs.cancelQueuedRun(underway!.job_run_id!, new Date());
  expect(inShort(await runSchedule(target, 'changes'))).toEqual([
    ['full', ...upsert(red, blue, lamp)]
  ]);
  expect(await db.liveDeliveries.getDeliveryOfTarget(target.id)).toMatchObject({ full_due: false });
});

it('pauses full deliveries with the target, its channel or its owner', async () => {
  const target = await newTarget({ live: withFull() });
  await deliver(target);
  expect((await patch(target, { enabled: false })).live).toMatchObject({
    paused: true,
    next_full_run_at: null
  });
  sent = [];
  await runJobs(daysLater(2));
  expect(sent).toEqual([]);
  expect((await patch(target, { enabled: true })).live).toMatchObject({
    paused: false,
    next_full_run_at: expect.any(String)
  });

  await json(call('POST', `${base}/channels/web/pause`, {}));
  expect(await runSchedule(target, 'full')).toEqual([]);
  expect((await runsOf(target))[0]).toMatchObject({ reason: 'paused', content: 'full' });
  await json(call('POST', `${base}/channels/web/resume`, {}));
  await runJobs();
  expect(inShort(sent)).toEqual([['full', ...upsert(red, blue, lamp)]]);

  const saved = (await db.liveDeliveries.getDeliveryOfTarget(target.id))!;
  await db.liveDeliveries.updateDelivery({ ...saved, owner_id: 'nobody' });
  expect(await runSchedule(target, 'full')).toEqual([]);
  expect(await liveOf(target)).toMatchObject({
    pause_reason: 'owner_access',
    next_run_at: null,
    next_full_run_at: null
  });
  expect((await patch(target, { enabled: true })).live).toMatchObject({
    pause_reason: null,
    next_run_at: expect.any(String),
    next_full_run_at: expect.any(String)
  });
});

it('has full deliveries only while they are asked for and only changes are sent', async () => {
  const target = await newTarget();
  const full = async () => (await schedulesOf(target)).full;
  const refused = { send: 'everything', live: withFull() };
  expect((await call('PATCH', `${deliveries}/${target.id}`, refused)).status).toBe(400);
  // One that is paused gets a schedule that is paused too
  await patch(target, { enabled: false, live: withFull() });
  expect(await full()).toMatchObject({ enabled: false });
  await patch(target, { enabled: true });
  expect(await full()).toMatchObject({ enabled: true });
  await patch(target, { live: withFull({ full_recurrence: null }) });
  expect(await full()).toBeNull();
  await patch(target, { live: withFull() });
  await patch(target, { send: 'everything' });
  expect(await full()).toBeNull();
  await patch(target, { send: 'changes', live: withFull() });
  expect(await full()).not.toBeNull();
  await json(call('DELETE', `${deliveries}/${target.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
});

it('looks only at products that changed, or that match now and did not before', async () => {
  const target = await newTarget({ live: live(['Chair', 'Lamp']) });
  await deliver(target);
  const looked: (readonly string[] | undefined)[] = [];
  const { listed } = db.listings;
  db.listings.listed = (id, roots) => {
    looked.push(roots);
    return listed.call(db.listings, id, roots);
  };
  await set(lamp, stock, 6);
  await deliver(target);
  expect(looked).toEqual([[lamp]]);

  // As when a product becomes complete, which changes nothing of it
  const baseline = (await db.deliveries.getBaseline(target.id))!;
  await db.deliveries.saveBaseline({ ...baseline, matched: [lamp] });
  await db.listings.delist(target.id, [red, blue], new Date());
  expect(inShort(await deliver(target))).toEqual([['changes', ...upsert(red, blue)]]);
  expect(looked).toEqual([[lamp], [chair]]);
});

it('refuses what does not go with only changes', async () => {
  const refused = async (body: Record<string, unknown>) => {
    const secret = body['method'] === 'file' ? {} : { secret: 'delivery-signing-secret' };
    const response = await call('POST', deliveries, {
      name: 'Refused',
      method: 'http',
      config: { url: 'https://example.com/receive' },
      send: 'changes',
      ...secret,
      ...body
    });
    expect(response.status).toBe(400);
  };
  await refused({ method: 'file', config: {} });
  await refused({ format: 'google_xml' });
  await refused({ follows: 'releases' });
  await refused({ fast_path: { fields: [stock], key_fields: [] } });
  await refused({
    format: 'csv',
    output_template: [{ name: 'operation', source: { type: 'entity_id' } }]
  });
  const target = await newTarget({ send: 'everything' });
  expect((await call('POST', `${deliveries}/${target.id}/run`, { everything: true })).status).toBe(
    400
  );
});

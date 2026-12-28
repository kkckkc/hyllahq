import type { AuditEntry } from '../../api-types/src/auditContract';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type {
  LiveDelivery,
  LivePreview,
  LiveRun
} from '../../api-types/src/liveDeliveriesContract';
import type { Notification } from '../../api-types/src/notificationsContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { DeliveryError } from '@hyllahq/server/domain/deliveries/deliveryErrors';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const live = `${base}/live-deliveries`;
const password = 'correct horse';
const PUBLISHER = ['workspace.view', 'data.view', 'schema.edit'];

type Row = { entity_id: string; values: Record<string, unknown> };
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let nameId: string;
let shirt: string;
let shoe: string;
/** What each address was sent, oldest first. */
let sent: Map<string, unknown[]>;
/** Addresses that refuse what they are sent. */
let down: Set<string>;

const callAs = (cookie: string, method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
const call = (method: string, path: string, body?: unknown) => callAs(admin, method, path, body);
const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};
const post = <T = { id: string }>(path: string, body: unknown = {}) =>
  json<T>(call('POST', path, body));

const login = async (username: string) => {
  const session = await callAs('', 'POST', '/auth/login', { username, password });
  return session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const settle = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createLiveDeliveryJob(db),
      createDeliveryJob(db, config, {
        ...defaultSenders,
        http: async ({ config: { url }, file }) => {
          if (down.has(url!)) throw new DeliveryError('The receiver refused it', true);
          sent.set(url!, [...(sent.get(url!) ?? []), JSON.parse(file.bytes.toString())]);
        }
      })
    ],
    now: () => new Date(),
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  for (let round = 0; round < 6; round++) {
    await server.poll();
    await server.idle();
    pass(1_000);
  }
};

const setName = (entity: string, value: string, locale = 'en') =>
  json(call('PUT', `${base}/entities/${entity}/values/${nameId}/${locale}/*/*`, { value }));

const urlOf = (name: string) => `https://example.com/${name.toLowerCase()}`;
const newTarget = (name: string, channel = 'web', more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${base}/channels/${channel}/deliveries`, {
    name,
    method: 'http',
    config: { url: urlOf(name) },
    secret: 'delivery-signing-secret',
    locale: 'en',
    follows: 'live',
    ...more
  });
/** The records of the last file a target was sent. */
const lastSent = (name: string) => (sent.get(urlOf(name)) ?? []).at(-1) as Row[] | undefined;
const namesSent = (name: string) =>
  lastSent(name)
    ?.map(row => Object.values(row.values)[0])
    .sort();

const bodyOf = (targets: DeliveryTarget[], more: Record<string, unknown> = {}) => ({
  name: 'Feeds',
  recurrence: { type: 'daily', timeUtc: '04:00' },
  targets: targets.map(target => target.id),
  ...more
});
const create = (targets: DeliveryTarget[], more?: Record<string, unknown>) =>
  post<LiveDelivery>(live, bodyOf(targets, more));
const update = (made: LiveDelivery, targets: DeliveryTarget[], more?: Record<string, unknown>) =>
  json<LiveDelivery>(call('PUT', `${live}/${made.id}`, bodyOf(targets, more)));
const get = (id: string) => json<LiveDelivery>(call('GET', `${live}/${id}`));
const runsOf = async (id: string) =>
  (await json<{ items: LiveRun[]; total: number }>(call('GET', `${live}/${id}/runs`))).items;
/** Runs it now and gives what came of it. */
const run = async (id: string) => {
  await post(`${live}/${id}/run`);
  await settle();
  return (await runsOf(id))[0]!;
};
const statuses = (one: LiveRun) =>
  Object.fromEntries(one.targets.map(({ name, run: of }) => [name, of.reason ?? of.status]));
const deliver = async (target: DeliveryTarget) => {
  const path = `${base}/channels/${target.channel}/deliveries/${target.id}`;
  await post(`${path}/run`);
  await settle();
  return json<DeliveryRun[]>(call('GET', `${path}/runs`));
};
const listed = async (target: DeliveryTarget) =>
  (await db.listings.listed(target.id)).map(listing => listing.entity_id).sort();

const criteria = (...conditions: unknown[]) => ({
  selection: { entity_type_id: typeId, record_filter: { match: 'all', conditions } }
});
const named = (text: string) => criteria({ field: 'text', text });

const inbox = async (cookie = admin) =>
  (await json<{ items: Notification[] }>(callAs(cookie, 'GET', `${base}/notifications`))).items;
const titles = async (cookie?: string) => (await inbox(cookie)).map(item => item.title).reverse();

const addUser = async (username: string, capabilities: string[]) => {
  const now = new Date();
  const role = await post(`${base}/roles`, { label: username, capabilities });
  await db.auth.createUser({
    id: username,
    username,
    display_name: username,
    email: null,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_admin: false,
    is_active: true,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberRoles('default', username, [role.id], now)
  );
  return login(username);
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 0, 5, 12));
  sent = new Map();
  down = new Set();
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const code of ['en', 'sv']) await post(`${base}/locales`, { code, label: code });
  await post(`${base}/catalogs`, { code: 'shoes', label: 'Shoes' });
  await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: ['en', 'sv'] });
  await post(`${base}/channels`, {
    code: 'print',
    label: 'Print',
    locale_codes: ['en', 'sv'],
    catalog_code: 'shoes'
  });
  const group = await post(`${base}/attribute-groups`, { code: 'basic', label: 'Basic' });
  nameId = (
    await post(`${base}/attributes`, {
      code: 'name',
      label: 'name',
      type: 'text',
      config: {},
      group_ids: [group.id],
      localizable: true
    })
  ).id;
  typeId = (
    await post(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      asset_roles: everyDefaultAssetRole(),
      base_group_ids: [group.id]
    })
  ).id;
  const add = async (name: string) => {
    const { id } = await post(`${base}/entities`, { entity_type_id: typeId, status: 'active' });
    await setName(id, name);
    return id;
  };
  shirt = await add('Blue shirt');
  shoe = await add('Blue shoe');
  await setName(shoe, 'Blå sko', 'sv');
  await json(call('POST', `${base}/entities/${shoe}/catalogs`, { catalog_code: 'shoes' }));
});

afterEach(async () => {
  vi.useRealTimers();
  await db.core.close();
});

it('sends each target what its own channel has of what matches, in its own language', async () => {
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print', { locale: 'sv' });
  const made = await create([web, print], {
    ...named('blue'),
    recurrence: { type: 'interval', minutes: 5 }
  });
  expect(made).toMatchObject({
    name: 'Feeds',
    when_unmatched: 'remove',
    paused: false,
    latest_run: null,
    owner: { name: 'admin' },
    targets: [
      { name: 'Print', channel_label: 'Print', locale: 'sv' },
      { name: 'Web', channel_label: 'Web', locale: 'en' }
    ]
  });
  pass(5 * 60_000);
  await settle();
  const [first] = await runsOf(made.id);
  expect(first).toMatchObject({ status: 'sent', targets: [{ name: 'Print' }, { name: 'Web' }] });
  expect(namesSent('Web')).toEqual(['Blue shirt', 'Blue shoe']);
  // The shirt is not in the catalog of the channel, which the criteria cannot change
  expect(namesSent('Print')).toEqual(['Blå sko']);
  const schedules = await db.jobs.listSchedules();
  expect(schedules.map(one => one.name)).toEqual([`live-delivery:${made.id}`]);
  const listOf = (channel: string) =>
    json<LiveDelivery[]>(call('GET', `${live}?channel=${channel}`));
  expect(await listOf('print')).toMatchObject([{ id: made.id, latest_run: { status: 'sent' } }]);
  const [shown] = await json<DeliveryTarget[]>(call('GET', `${base}/channels/web/deliveries`));
  expect(shown!.live_delivery).toEqual({
    id: made.id,
    name: 'Feeds',
    recurrence: { type: 'interval', minutes: 5 },
    paused: false
  });
});

it('sends a target nothing while it is up to date, unless asked to', async () => {
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print');
  const made = await create([web, print]);
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
  const idle = await run(made.id);
  expect(idle).toMatchObject({ status: 'skipped' });
  expect(idle.targets[0]!.run).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  expect(sent.get(urlOf('Web'))).toHaveLength(1);

  await setName(shirt, 'Red shirt');
  expect(statuses(await run(made.id))).toEqual({ Web: 'succeeded', Print: 'unchanged' });
  // Saving a target may change how it is sent anything
  await json(call('PATCH', `${base}/channels/print/deliveries/${print.id}`, { name: 'Print' }));
  expect(statuses(await run(made.id))).toEqual({ Web: 'unchanged', Print: 'succeeded' });

  // What was taken off and came back is not there, though the rows are as they were
  await post(`${base}/entities/${shirt}/archive`, { reason: 'seasonal', when: 'now' });
  await settle();
  expect(await listed(web)).toEqual([shoe]);
  await json(call('PATCH', `${base}/entities/${shirt}`, { status: 'active' }));
  expect(statuses(await run(made.id))).toMatchObject({ Web: 'succeeded' });
  expect(await listed(web)).toEqual([shirt, shoe].sort());

  await update(made, [web, print], { run_unchanged: true });
  expect(statuses(await run(made.id))).toEqual({ Web: 'succeeded', Print: 'succeeded' });
});

it('goes on with the others when one target fails, and tells only when that changes', async () => {
  const watcher = await addUser('watcher', ['workspace.view', 'data.view']);
  await json(
    callAs(watcher, 'PUT', `${base}/channels/print/releases/channel-watch/subscription`, {
      watching: true
    })
  );
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print');
  const made = await create([web, print]);
  down.add(urlOf('Print'));
  const first = await run(made.id);
  expect(first).toMatchObject({ status: 'partial' });
  expect(statuses(first)).toEqual({ Web: 'succeeded', Print: 'failed' });
  expect(first.targets[0]!.run.error).toBe('The receiver refused it');
  // Sent again though nothing changed, as it never arrived
  expect(statuses(await run(made.id))).toEqual({ Web: 'unchanged', Print: 'failed' });
  const partly = '“Feeds” was delivered to some of its targets';
  expect(await titles()).toEqual([partly]);

  down.clear();
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
  await run(made.id);
  await run(made.id);
  const told = [partly, '“Feeds” was delivered', '“Feeds” had nothing to deliver'];
  expect(await titles()).toEqual(told);
  expect(await titles(watcher)).toEqual(told);
  expect((await inbox())[0]).toMatchObject({ kind: 'live.finished', live_delivery_id: made.id });

  down.add(urlOf('Web')).add(urlOf('Print'));
  await setName(shoe, 'Red shoe');
  expect(await run(made.id)).toMatchObject({ status: 'failed' });
  expect((await inbox())[0]).toMatchObject({
    kind: 'live.failed',
    body: 'None of its 2 targets could be delivered to.'
  });
});

it('takes off what no longer matches, also when the target is delivered to by hand', async () => {
  const web = await newTarget('Web');
  await deliver(web);
  expect(await listed(web)).toEqual([shirt, shoe].sort());
  const made = await create([web], named('blue'));
  // Everything matches, so it holds what it was sent by hand
  expect(await run(made.id)).toMatchObject({ status: 'skipped' });

  await setName(shirt, 'Red shirt');
  await run(made.id);
  expect(await listed(web)).toEqual([shoe]);
  expect(sent.get(urlOf('Web'))!.at(-1)).toMatchObject({ operations: [{ entity_id: shirt }] });

  await setName(shirt, 'Blue shirt again');
  await setName(shoe, 'Red shoe');
  // The delivery and what it takes off are of the same moment here, so they can be in either order
  const by_hand = (await deliver(web)).slice(0, 2).toSorted((x, y) => +x.delist - +y.delist);
  expect(by_hand).toMatchObject([
    { trigger: 'manual', records: 1, delist: false },
    { trigger: 'manual', records: 1, delist: true }
  ]);
  expect(await listed(web)).toEqual([shirt]);
});

it('leaves what no longer matches when asked to', async () => {
  const web = await newTarget('Web');
  const made = await create([web], { ...named('blue'), when_unmatched: 'keep' });
  await run(made.id);
  await setName(shirt, 'Red shirt');
  await run(made.id);
  expect(namesSent('Web')).toEqual(['Blue shoe']);
  expect(await listed(web)).toEqual([shirt, shoe].sort());

  // Taken off once that is changed, though nothing else is
  await update(made, [web], { ...named('blue'), when_unmatched: 'remove' });
  expect(await run(made.id)).toMatchObject({ status: 'skipped' });
  expect(await listed(web)).toEqual([shoe]);
});

it('leaves a target as it is when nothing matches', async () => {
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print');
  const made = await create([web, print], named('blue'));
  await run(made.id);
  await update(made, [web, print], named('shirt'));
  expect(statuses(await run(made.id))).toEqual({ Web: 'succeeded', Print: 'no_matches' });
  expect(await listed(print)).toEqual([shoe]);
  await update(made, [web, print], named('nothing like this'));
  expect(await run(made.id)).toMatchObject({ status: 'skipped' });
  expect(await listed(web)).toEqual([shirt]);
  expect((await inbox())[0]!.body).toBe(
    'No products match the criteria. The targets keep what they hold.'
  );
});

it('goes by the readiness of each channel', async () => {
  await post(`${base}/channels`, { code: 'app', label: 'App', locale_codes: ['en', 'sv'] });
  await json(
    call('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: [{ attribute_id: nameId, channel: 'app' }]
    })
  );
  const english = await newTarget('English', 'app');
  const swedish = await newTarget('Swedish', 'app', { locale: 'sv' });
  const ready = criteria({ field: 'readiness', channel: 'web', locale: 'en', value: 'ready' });
  const made = await create([english, swedish], ready);
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
  expect(await listed(english)).toEqual([shirt, shoe].sort());
  expect(await listed(swedish)).toEqual([shoe]);
  // Though the shirt can be sent there without its name, when nothing asks for ready products
  await update(made, [english, swedish]);
  await run(made.id);
  expect(await listed(swedish)).toEqual([shirt, shoe].sort());
});

it('says why its criteria cannot be used, and keeps what the target holds', async () => {
  const view = await post(`${base}/saved-views`, {
    entity_type_id: typeId,
    name: 'All',
    visibility: 'private',
    query: {},
    columns: null
  });
  const web = await newTarget('Web');
  const made = await create([web], { selection: { entity_type_id: typeId, view_id: view.id } });
  expect(made.criteria).toEqual({ record_filter: { match: 'all', conditions: [] }, view: 'All' });
  await run(made.id);
  await json(call('DELETE', `${base}/saved-views/${view.id}`));
  const failed = await run(made.id);
  expect(failed).toMatchObject({ status: 'failed', reason: null });
  expect(statuses(failed)).toEqual({ Web: 'view_unavailable' });
  expect(await listed(web)).toEqual([shirt, shoe].sort());
  expect((await inbox())[0]!.body).toBe('The saved view it follows is gone or no longer shared.');
  expect((await get(made.id)).criteria).toEqual({ record_filter: null, view: null });
});

it('has a target in one live delivery, which only takes those that follow live data', async () => {
  const web = await newTarget('Web');
  const released = await newTarget('Released', 'web', { follows: 'releases' });
  const undecided = await newTarget('Undecided');
  const stored = (await db.deliveries.getTargetById(undecided.id))!;
  await db.deliveries.updateTarget({ ...stored, follows: null });
  const made = await create([web]);
  const refused = async (targets: string[], more = {}) => {
    const response = await call('POST', live, { ...bodyOf([], more), targets });
    return [response.status, ((await response.json()) as { message: string }).message];
  };
  expect(await refused([web.id])).toEqual([409, 'Web already belongs to the live delivery Feeds']);
  expect(await refused([released.id])).toEqual([
    400,
    'Released follows releases and cannot be sent live data'
  ]);
  expect((await refused([undecided.id]))[0]).toBe(400);
  expect((await refused(['none']))[0]).toBe(404);
  expect((await refused([]))[0]).toBe(400);
  const gone = criteria({ field: 'catalog', op: 'any_of', values: ['gone'] });
  expect((await refused([web.id], gone))[0]).toBe(400);
  // Nothing was left behind by those that were refused
  expect(await json<LiveDelivery[]>(call('GET', live))).toHaveLength(1);
  expect(await db.jobs.listSchedules()).toHaveLength(1);

  await json(call('DELETE', `${live}/${made.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
  await create([web]);
});

it('counts what matches for each target before it is saved', async () => {
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print');
  const preview = (selection: unknown) =>
    post<LivePreview[]>(`${live}/preview`, { selection, targets: [web.id, print.id] });
  expect(await preview(named('blue').selection)).toEqual([
    { target_id: web.id, matched: 2, problem: null },
    { target_id: print.id, matched: 1, problem: null }
  ]);
  const gone = criteria({ field: 'catalog', op: 'any_of', values: ['gone'] });
  expect(await preview(gone.selection)).toMatchObject([
    { matched: null, problem: 'broken_criteria' },
    { matched: null, problem: 'broken_criteria' }
  ]);
});

it('leaves out disabled targets, and those with a delivery underway', async () => {
  const web = await newTarget('Web');
  const print = await newTarget('Print', 'print');
  const made = await create([web, print]);
  const path = `${base}/channels/print/deliveries/${print.id}`;
  await json(call('PATCH', path, { enabled: false }));
  expect(statuses(await run(made.id))).toEqual({ Web: 'succeeded' });
  await json(call('PATCH', path, { enabled: true }));

  // Queued before it, so that it has not been delivered when the live delivery starts
  const { id } = made;
  await post(`${path}/run`);
  const job = createLiveDeliveryJob(db);
  const work = (runId: string) =>
    job.handler({
      runId,
      payload: { live_delivery_id: id },
      signal: new AbortController().signal,
      checkpoint: null,
      commitChunk: async (write: (tx: DatabaseAdapter) => Promise<unknown>) => {
        await db.core.transaction(write);
      }
    } as unknown as Parameters<typeof job.handler>[0]);
  await work('by-itself');
  await work('by-itself');
  const [started] = await runsOf(id);
  expect(started).toMatchObject({ status: 'running' });
  expect(statuses(started!)).toEqual({ Web: 'queued', Print: 'in_progress' });
  expect(await runsOf(id)).toHaveLength(2);
  await settle();
  expect((await runsOf(id))[0]).toMatchObject({ status: 'skipped' });
});

it('ends a run whose delivery was cancelled when the next one starts', async () => {
  const web = await newTarget('Web');
  const made = await create([web]);
  await db.liveDeliveries.createRun({
    id: 'lost',
    live_delivery_id: made.id,
    job_run_id: 'lost',
    status: 'running',
    reason: null,
    outcome: null,
    created_at: new Date(),
    finished_at: null
  });
  await post(`${base}/channels/web/deliveries/${web.id}/run`);
  const [queued] = await db.deliveries.listRuns(web.id, 1);
  await db.deliveries.createRun({
    ...queued!,
    id: 'lost',
    job_run_id: null,
    live_run_id: 'lost',
    status: 'running'
  });
  // Runs are listed by when they were made
  pass(1_000);
  await run(made.id);
  const [, lost] = await runsOf(made.id);
  expect(lost).toMatchObject({
    status: 'failed',
    targets: [{ run: { status: 'failed', error: 'The delivery was lost' } }]
  });
});

it('pauses when its owner loses access, until someone else takes it over', async () => {
  const web = await newTarget('Web');
  const owner = await addUser('owner', PUBLISHER);
  const made = await json<LiveDelivery>(callAs(owner, 'POST', live, bodyOf([web])));
  expect(made.owner.name).toBe('owner');
  await db.core.transaction(tx => tx.workspaces.setMemberRoles('default', 'owner', [], new Date()));
  const boss = await addUser('boss', [...PUBLISHER, 'members.manage']);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'owner_access' });
  expect(await get(made.id)).toMatchObject({
    paused: true,
    pause_reason: 'owner_access',
    next_run_at: null
  });
  expect(await titles(boss)).toEqual(['The live delivery “Feeds” was paused']);
  expect(sent.size).toBe(0);
  const resumed = await json<LiveDelivery>(callAs(boss, 'POST', `${live}/${made.id}/resume`));
  expect(resumed).toMatchObject({ paused: false, pause_reason: null, owner: { name: 'boss' } });
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
});

it('pauses when its last target is gone, until it has another', async () => {
  const print = await newTarget('Print', 'print');
  const web = await newTarget('Web');
  const made = await create([print]);
  await json(call('DELETE', `${base}/channels/print`));
  expect(await get(made.id)).toMatchObject({ targets: [], paused: false });
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'no_targets' });
  expect(await get(made.id)).toMatchObject({ paused: true, pause_reason: 'no_targets' });
  expect((await call('POST', `${live}/${made.id}/resume`)).status).toBe(400);
  await update(made, [web]);
  expect(await post(`${live}/${made.id}/resume`)).toMatchObject({ paused: false });
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
});

it('is paused and resumed by hand, and logs its changes', async () => {
  const web = await newTarget('Web');
  const made = await create([web]);
  expect(await post(`${live}/${made.id}/pause`)).toMatchObject({
    paused: true,
    pause_reason: null,
    next_run_at: null
  });
  // It can still be run by hand
  expect(await run(made.id)).toMatchObject({ status: 'sent' });
  expect(await post(`${live}/${made.id}/resume`)).toMatchObject({ paused: false });
  await json(call('DELETE', `${live}/${made.id}`));
  const log = await json<{ items: AuditEntry[] }>(call('GET', `${base}/audit?kind=live_delivery`));
  expect(log.items.map(item => item.action)).toEqual(['delete', 'update', 'update', 'create']);
  expect(log.items.at(-1)).toMatchObject({
    target_label: 'Feeds',
    new_value: { name: 'Feeds', targets: [web.id], paused: false }
  });
});

it('is refused to those who may not publish, and to tokens', async () => {
  const web = await newTarget('Web');
  const viewer = await addUser('viewer', ['workspace.view', 'data.view']);
  expect((await callAs(viewer, 'POST', live, bodyOf([web]))).status).toBe(403);
  expect((await callAs(viewer, 'GET', live)).status).toBe(403);
  const made = await create([web]);
  for (const what of ['pause', 'resume', 'run']) {
    expect((await callAs(viewer, 'POST', `${live}/${made.id}/${what}`)).status).toBe(403);
  }
  const { token } = await post<{ token: string }>('/auth/tokens', {
    workspace: 'default',
    name: 'CI',
    capabilities: PUBLISHER
  });
  const asToken = (method: string, path: string, body?: unknown) =>
    app.request(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  expect((await asToken('POST', live, bodyOf([web]))).status).toBe(403);
  expect((await asToken('GET', live)).status).toBe(200);
  await post('/workspaces', { id: 'shop', name: 'Shop' });
  expect((await call('POST', `/workspaces/shop/live-deliveries/${made.id}/run`)).status).toBe(404);
});

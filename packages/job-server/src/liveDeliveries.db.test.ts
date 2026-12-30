import type { AuditEntry } from '../../api-types/src/auditContract';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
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
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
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

const DAILY = { recurrence: { type: 'daily', timeUtc: '04:00' } };
const pathOf = ({ channel, id }: DeliveryTarget) => `${base}/channels/${channel}/deliveries/${id}`;
const patch = (target: DeliveryTarget, body: unknown, cookie = admin) =>
  json<DeliveryTarget>(callAs(cookie, 'PATCH', pathOf(target), body));
/** Has the target kept up to date, or changes how. */
const keep = (target: DeliveryTarget, more: Record<string, unknown> = {}, cookie = admin) =>
  patch(target, { live: { ...DAILY, ...more } }, cookie);
const get = async ({ channel, id }: DeliveryTarget) =>
  (await json<DeliveryTarget[]>(call('GET', `${base}/channels/${channel}/deliveries`))).find(
    target => target.id === id
  )!;
const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${pathOf(target)}/runs`));
const liveOf = async ({ id }: DeliveryTarget) => (await db.liveDeliveries.getDeliveryOfTarget(id))!;
const trigger = async (target: DeliveryTarget) => {
  const { id } = await liveOf(target);
  await triggerSchedule(db, (await db.jobs.getScheduleByName(`live-delivery:${id}`))!.id);
};
/** Runs its schedule now and gives what came of it. */
const run = async (target: DeliveryTarget) => {
  await trigger(target);
  await settle();
  const [last] = (await runsOf(target)).filter(one => !one.delist && one.trigger === 'schedule');
  return last?.reason ?? last?.status;
};
const deliver = async (target: DeliveryTarget) => {
  await post(`${pathOf(target)}/run`);
  await settle();
  return runsOf(target);
};
const listed = async (target: DeliveryTarget) =>
  (await db.listings.listed(target.id)).map(listing => listing.entity_id).sort();

const matching = (...conditions: unknown[]) => ({
  selection: { entity_type_id: typeId, record_filter: { match: 'all', conditions } }
});
const named = (text: string) => matching({ field: 'text', text });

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

it('sends what its channel has of what matches, in its own language, on its schedule', async () => {
  const web = await newTarget('Web', 'web', {
    live: { ...named('blue'), recurrence: { type: 'interval', minutes: 5 } }
  });
  const print = await keep(await newTarget('Print', 'print', { locale: 'sv' }), named('blue'));
  expect(web.live).toMatchObject({
    recurrence: { type: 'interval', minutes: 5 },
    paused: false,
    pause_reason: null,
    settings: { when_unmatched: 'remove', run_unchanged: false, owner: { name: 'admin' } }
  });
  pass(5 * 60_000);
  await settle();
  expect(namesSent('Web')).toEqual(['Blue shirt', 'Blue shoe']);
  expect(namesSent('Print')).toBeUndefined();
  expect(await run(print)).toBe('succeeded');
  // The shirt is not in the catalog of the channel, which the criteria cannot change
  expect(namesSent('Print')).toEqual(['Blå sko']);
});

it('sends nothing while the target is up to date, unless asked to', async () => {
  const web = await keep(await newTarget('Web'));
  expect(await run(web)).toBe('succeeded');
  expect(await run(web)).toBe('unchanged');
  expect(sent.get(urlOf('Web'))).toHaveLength(1);
  await setName(shirt, 'Red shirt');
  expect(await run(web)).toBe('succeeded');
  // Saving a target may change how it is sent anything
  await patch(web, { name: 'Web' });
  expect(await run(web)).toBe('succeeded');

  // What was taken off and came back is not there, though the rows are as they were
  await post(`${base}/entities/${shirt}/archive`, { reason: 'seasonal', when: 'now' });
  await settle();
  expect(await listed(web)).toEqual([shoe]);
  await json(call('PATCH', `${base}/entities/${shirt}`, { status: 'active' }));
  expect(await run(web)).toBe('succeeded');
  expect(await listed(web)).toEqual([shirt, shoe].sort());

  await keep(web, { run_unchanged: true });
  await run(web);
  expect(await run(web)).toBe('succeeded');
});

it('tells the owner and who watches the channel, but only when the outcome changes', async () => {
  const watcher = await addUser('watcher', ['workspace.view', 'data.view']);
  await json(
    callAs(watcher, 'PUT', `${base}/channels/web/releases/channel-watch/subscription`, {
      watching: true
    })
  );
  const web = await keep(await newTarget('Web'));
  down.add(urlOf('Web'));
  expect(await run(web)).toBe('failed');
  // Sent again though nothing changed, as it never arrived
  expect(await run(web)).toBe('failed');
  const failed = 'The scheduled delivery to “Web” failed';
  expect(await titles()).toEqual([failed]);
  expect((await inbox())[0]).toMatchObject({
    kind: 'live.failed',
    body: 'The target could not be delivered to.',
    delivery_target: { channel: 'web', id: web.id }
  });

  down.clear();
  for (let round = 0; round < 3; round++) await run(web);
  const told = [failed, 'Delivered to “Web”', 'Nothing to deliver to “Web”'];
  expect(await titles()).toEqual(told);
  expect(await titles(watcher)).toEqual(told);
});

it('takes off what no longer matches, also when the target is delivered to by hand', async () => {
  const web = await newTarget('Web');
  await deliver(web);
  expect(await listed(web)).toEqual([shirt, shoe].sort());
  await keep(web, named('blue'));
  await run(web);

  await setName(shirt, 'Red shirt');
  await run(web);
  expect(await listed(web)).toEqual([shoe]);
  expect(sent.get(urlOf('Web'))!.at(-1)).toMatchObject({ operations: [{ entity_id: shirt }] });

  await setName(shirt, 'Blue shirt again');
  await setName(shoe, 'Red shoe');
  // The run that then takes the shoe off can have the same time, so their order says nothing
  const byHand = (await deliver(web)).find(one => !one.delist);
  expect(byHand).toMatchObject({ trigger: 'manual', records: 1 });
  expect(await listed(web)).toEqual([shirt]);
});

it('leaves what no longer matches when asked to', async () => {
  const web = await keep(await newTarget('Web'), { ...named('blue'), when_unmatched: 'keep' });
  await run(web);
  await setName(shirt, 'Red shirt');
  await run(web);
  expect(namesSent('Web')).toEqual(['Blue shoe']);
  expect(await listed(web)).toEqual([shirt, shoe].sort());
  await keep(web, { ...named('blue'), when_unmatched: 'remove' });
  await run(web);
  expect(await listed(web)).toEqual([shoe]);
});

it('leaves the target as it is when nothing matches', async () => {
  const web = await keep(await newTarget('Web'), named('shirt'));
  await run(web);
  await keep(web, named('nothing like this'));
  expect(await run(web)).toBe('no_matches');
  expect(await listed(web)).toEqual([shirt]);
  expect((await inbox())[0]!.body).toBe(
    'No products match the criteria. The target keeps what it holds.'
  );
});

it('goes by the readiness of its own channel and language', async () => {
  await post(`${base}/channels`, { code: 'app', label: 'App', locale_codes: ['en', 'sv'] });
  await json(
    call('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: [{ attribute_id: nameId, channel: 'app' }]
    })
  );
  const ready = matching({ field: 'readiness', channel: 'web', locale: 'en', value: 'ready' });
  const english = await keep(await newTarget('English', 'app'), ready);
  const swedish = await keep(await newTarget('Swedish', 'app', { locale: 'sv' }), ready);
  await run(english);
  await run(swedish);
  expect(await listed(english)).toEqual([shirt, shoe].sort());
  expect(await listed(swedish)).toEqual([shoe]);
  // Though the shirt can be sent there without its name, when nothing asks for ready products
  await keep(swedish);
  await run(swedish);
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
  const web = await keep(await newTarget('Web'), {
    selection: { entity_type_id: typeId, view_id: view.id }
  });
  expect(web.live!.settings!.criteria).toEqual({
    record_filter: { match: 'all', conditions: [] },
    view: 'All'
  });
  await run(web);
  await json(call('DELETE', `${base}/saved-views/${view.id}`));
  expect(await run(web)).toBe('view_unavailable');
  expect(await listed(web)).toEqual([shirt, shoe].sort());
  expect((await inbox())[0]!.body).toBe('The saved view it follows is gone or no longer shared.');
  expect((await get(web)).live!.settings!.criteria).toEqual({ record_filter: null, view: null });
});

it('is only for targets that follow live data, and saves nothing when it is refused', async () => {
  const web = await newTarget('Web');
  const released = await newTarget('Released', 'web', { follows: 'releases' });
  const undecided = await newTarget('Undecided');
  const stored = (await db.deliveries.getTargetById(undecided.id))!;
  await db.deliveries.updateTarget({ ...stored, follows: null });
  const refused = async (target: DeliveryTarget, more = {}) => {
    const response = await call('PATCH', pathOf(target), {
      name: 'Renamed',
      live: { ...DAILY, ...more }
    });
    return [response.status, ((await response.json()) as { message: string }).message];
  };
  expect(await refused(released)).toEqual([
    400,
    'Renamed follows releases and cannot be sent live data'
  ]);
  expect((await refused(undecided))[0]).toBe(400);
  const gone = matching({ field: 'catalog', op: 'any_of', values: ['gone'] });
  expect((await refused(web, gone))[0]).toBe(400);
  const made = await call('POST', `${base}/channels/web/deliveries`, {
    name: 'New',
    method: 'file',
    follows: 'live',
    live: { ...DAILY, ...gone }
  });
  expect(made.status).toBe(400);
  const targets = await json<DeliveryTarget[]>(call('GET', `${base}/channels/web/deliveries`));
  expect(targets.map(({ name }) => name).sort()).toEqual(['Released', 'Undecided', 'Web']);
  expect(await db.jobs.listSchedules()).toEqual([]);
});

it('counts what matches before it is saved', async () => {
  const preview = (channel: string, selection: unknown) =>
    post(`${base}/channels/${channel}/deliveries/preview`, { locale: 'en', selection });
  expect(await preview('web', named('shirt').selection)).toEqual({
    matched: 1,
    total: 2,
    problem: null
  });
  expect(await preview('print', named('shirt').selection)).toMatchObject({ matched: 0, total: 1 });
  const gone = matching({ field: 'catalog', op: 'any_of', values: ['gone'] });
  expect(await preview('web', gone.selection)).toMatchObject({
    matched: null,
    problem: 'broken_criteria'
  });
});

it('pauses and resumes with its target, and logs its changes', async () => {
  const web = await keep(await newTarget('Web'));
  const paused = await patch(web, { enabled: false });
  expect(paused).toMatchObject({ enabled: false, live: { paused: true, next_run_at: null } });
  // Changing how it is kept up to date does not start it
  expect((await keep(web, { run_unchanged: true })).live!.paused).toBe(true);
  expect(await patch(web, { enabled: true })).toMatchObject({
    enabled: true,
    live: { paused: false, pause_reason: null }
  });
  // It keeps going when something else is saved
  expect((await patch(web, { name: 'Shop' })).live!.paused).toBe(false);
  expect((await liveOf(web)).name).toBe('Shop');
  expect((await patch(web, { live: null })).live).toBeNull();
  expect(await db.jobs.listSchedules()).toEqual([]);
  const log = await json<{ items: AuditEntry[] }>(
    call('GET', `${base}/audit?kind=delivery_target`)
  );
  expect(log.items).toHaveLength(5);
  expect(log.items[0]).toMatchObject({ target_label: 'Shop', new_value: { live: null } });
  expect(log.items.at(-1)).toMatchObject({ old_value: { live: null } });
});

it('starts paused on a target that is made paused', async () => {
  const web = await newTarget('Web', 'web', { enabled: false, live: DAILY });
  expect(web.live!.paused).toBe(true);
});

it('waits for a delivery that is underway, and counts each job once', async () => {
  const web = await keep(await newTarget('Web'));
  // Queued before it, so that it has not been delivered when the schedule starts
  await post(`${pathOf(web)}/run`);
  pass(1_000);
  const { id } = await liveOf(web);
  const job = createLiveDeliveryJob(db);
  const work = () =>
    job.handler({
      runId: 'by-itself',
      payload: { live_delivery_id: id },
      signal: new AbortController().signal,
      checkpoint: null,
      commitChunk: async (write: (tx: DatabaseAdapter) => Promise<unknown>) => {
        await db.core.transaction(write);
      }
    } as unknown as Parameters<typeof job.handler>[0]);
  await work();
  await work();
  expect((await runsOf(web)).map(one => one.reason)).toEqual(['in_progress', null]);
  expect(await db.liveDeliveries.getRunByJob('by-itself')).toMatchObject({ status: 'skipped' });
});

it('ends a run whose delivery was cancelled when the next one starts', async () => {
  const web = await keep(await newTarget('Web'));
  await db.liveDeliveries.createRun({
    id: 'lost',
    live_delivery_id: (await liveOf(web)).id,
    job_run_id: 'lost',
    status: 'running',
    reason: null,
    outcome: null,
    created_at: new Date(),
    finished_at: null
  });
  await post(`${pathOf(web)}/run`);
  const [queued] = await db.deliveries.listRuns(web.id, 1);
  await db.deliveries.createRun({
    ...queued!,
    id: 'lost',
    job_run_id: null,
    live_run_id: 'lost',
    status: 'running'
  });
  pass(1_000);
  await run(web);
  expect(await db.liveDeliveries.getRunByJob('lost')).toMatchObject({ status: 'failed' });
  expect(await db.deliveries.getRun(web.id, 'lost')).toMatchObject({
    status: 'failed',
    error: 'The delivery was lost'
  });
});

it('pauses when its owner loses access, until someone else takes it over', async () => {
  const owner = await addUser('owner', PUBLISHER);
  const boss = await addUser('boss', [...PUBLISHER, 'members.manage']);
  const lose = async (target: DeliveryTarget) => {
    await db.core.transaction(tx =>
      tx.workspaces.setMemberRoles('default', 'owner', [], new Date())
    );
    expect(await run(target)).toBeUndefined();
    expect(await get(target)).toMatchObject({
      enabled: true,
      live: { paused: true, pause_reason: 'owner_access', next_run_at: null }
    });
  };
  const web = await newTarget('Web');
  expect((await keep(web, {}, owner)).live!.settings!.owner.name).toBe('owner');
  await lose(web);
  expect(await titles(boss)).toEqual(['Scheduled deliveries to “Web” were paused']);
  expect(sent.size).toBe(0);
  const resumed = await patch(web, { enabled: true }, boss);
  expect(resumed.live).toMatchObject({
    paused: false,
    pause_reason: null,
    settings: { owner: { name: 'boss' } }
  });
  expect(await run(web)).toBe('succeeded');
});

it('goes on once someone who may publish saves it, after its owner lost access', async () => {
  const web = await keep(await newTarget('Web'));
  const live = await liveOf(web);
  await db.liveDeliveries.updateDelivery({ ...live, owner_id: 'nobody' });
  await trigger(web);
  await settle();
  expect((await get(web)).live).toMatchObject({ pause_reason: 'owner_access' });
  expect((await keep(web)).live).toMatchObject({ paused: false, pause_reason: null });
});

it('is gone with its target, also when that goes with its channel', async () => {
  const web = await keep(await newTarget('Web'));
  await json(call('DELETE', pathOf(web)));
  expect(await db.jobs.listSchedules()).toEqual([]);
  const print = await keep(await newTarget('Print', 'print'));
  const { id } = await liveOf(print);
  await json(call('DELETE', `${base}/channels/print`));
  pass(24 * 3_600_000);
  await settle();
  expect(await db.jobs.listSchedules()).toEqual([]);
  expect(await db.liveDeliveries.getDelivery(id)).toBeNull();
});

it('is refused to those who may not publish, and to tokens', async () => {
  const web = await keep(await newTarget('Web'), named('blue'));
  const viewer = await addUser('viewer', ['workspace.view', 'data.view']);
  expect((await callAs(viewer, 'PATCH', pathOf(web), { live: null })).status).toBe(403);
  const [shown] = await json<DeliveryTarget[]>(
    callAs(viewer, 'GET', `${base}/channels/web/deliveries`)
  );
  expect(shown!.live).toMatchObject({ paused: false, settings: null });

  const { token } = await post<{ token: string }>('/auth/tokens', {
    workspace: 'default',
    name: 'CI',
    capabilities: PUBLISHER
  });
  const asToken = (body: unknown) =>
    app.request(`/api${pathOf(web)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
  expect((await asToken({ live: DAILY })).status).toBe(403);
  // What else a target has can still be changed, and leaves the criteria with who chose them
  expect((await asToken({ name: 'Shop' })).status).toBe(200);
  expect((await get(web)).live!.settings).toMatchObject({ owner: { name: 'admin' } });
});

it('tells which targets leave a product out by their criteria', async () => {
  const web = await keep(await newTarget('Web'), named('shirt'));
  await keep(await newTarget('All'));
  const matches = async (id: string) =>
    json(call('GET', `${base}/entities/${id}/readiness/targets`));
  const told = { channel: 'web', id: web.id, name: 'Web' };
  expect(await matches(shirt)).toEqual({ targets: [{ ...told, matched: true }] });
  expect(await matches(shoe)).toEqual({ targets: [{ ...told, matched: false }] });
  await db.liveDeliveries.updateDelivery({ ...(await liveOf(web)), owner_id: 'nobody' });
  expect(await matches(shoe)).toEqual({ targets: [{ ...told, matched: null }] });
});

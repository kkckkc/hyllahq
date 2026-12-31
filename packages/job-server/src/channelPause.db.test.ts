import type {
  ChannelRun,
  ChannelWaiting,
  DeliveryTarget
} from '../../api-types/src/deliveriesContract';
import type { Release } from '../../api-types/src/releasesContract';
import type { WorkspaceRelease } from '../../api-types/src/workspaceReleasesContract';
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
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let a: string;
let b: string;
/** What each address was sent, oldest first: the titles, or the raw file when it has none. */
let received: Map<string, unknown[]>;
/** Whether the receivers are out of reach for now, so that a delivery is tried again. */
let down: boolean;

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
const post = <T = { id: string }>(path: string, body: unknown = {}) =>
  json<T>(call('POST', path, body));

const http: typeof defaultSenders.http = async ({ config: { url = '' }, file }) => {
  if (down) throw new Error('Out of reach');
  const parsed = JSON.parse(file.bytes.toString()) as { values?: Record<string, string> }[];
  const titles = Array.isArray(parsed) && parsed.every(row => row.values?.['title'] !== undefined);
  const content = titles ? parsed.map(row => row.values!['title']).sort() : parsed;
  received.set(url, [...(received.get(url) ?? []), content]);
};
/** With `retry`, only deliveries are run, late enough for those that failed to be tried again. */
const runJobs = async (passes = 14, retry = false) => {
  const senders = { ...defaultSenders, http };
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config, senders),
      ...(retry
        ? []
        : [
            createLiveDeliveryJob(db),
            createFastPathJob(db, config, senders),
            createPublicationJob(db, config)
          ])
    ],
    now: () => new Date(Date.now() + (retry ? 3_600_000 : 10_000)),
    id: 'pause-worker',
    name: 'Pause worker',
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
const sent = (name: string) => received.get(urlOf(name)) ?? [];
const newTarget = (channel: string, name: string, more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${base}/channels/${channel}/deliveries`, {
    name,
    method: 'http',
    config: { url: urlOf(name) },
    secret: 'delivery-signing-secret',
    follows: 'live',
    ...more
  });
const setTitle = (id: string, value: string) =>
  json(call('PUT', `${base}/entities/${id}/values/${title}/*/*/*`, { value }));
const newProduct = async (name: string) => {
  const { id } = await post(`${base}/entities`, { entity_type_id: typeId, status: 'active' });
  await setTitle(id, name);
  return id;
};
const pause = (channel = 'web') => post(`${base}/channels/${channel}/pause`);
const resume = async (channel = 'web') => {
  await post(`${base}/channels/${channel}/resume`);
  await runJobs();
};
const waiting = (channel = 'web') =>
  json<ChannelWaiting>(call('GET', `${base}/channels/${channel}/waiting`));
const runs = async (channel = 'web') =>
  (await json<{ items: ChannelRun[] }>(call('GET', `${base}/channels/${channel}/runs`))).items;
const deliver = (target: DeliveryTarget) =>
  call('POST', `${base}/channels/${target.channel}/deliveries/${target.id}/run`);

const DAILY = { live: { recurrence: { type: 'daily', timeUtc: '04:00' } } };
const triggerLive = async ({ id }: { id: string }) => {
  const live = (await db.liveDeliveries.getDeliveryOfTarget(id))!;
  const schedule = (await db.jobs.getScheduleByName(`live-delivery:${live.id}`))!;
  await triggerSchedule(db, schedule.id);
};
const runLive = async (...targets: DeliveryTarget[]) => {
  for (const target of targets) await triggerLive(target);
  await runJobs(4);
};

const releases = `${base}/releases`;
const releaseOf = (id: string) => json<WorkspaceRelease>(call('GET', `${releases}/${id}`));
const act = async ({ id, revision }: WorkspaceRelease, command: string) => {
  await post(`${releases}/${id}/${command}`, { revision });
  await runJobs();
  return releaseOf(id);
};
const publish = async (targets: DeliveryTarget[], ids: string[], name = 'Launch') => {
  const { id } = await post<WorkspaceRelease>(releases, {
    name,
    selection: { entity_type_id: typeId, ids },
    options: { timing: { mode: 'now' }, targets: targets.map(target => target.id) }
  });
  await runJobs(3);
  return act(await releaseOf(id), 'confirm');
};
/** Undoes a release on all its channels, without running the jobs. */
const rollBack = async ({ id }: WorkspaceRelease) => {
  const path = `${releases}/${id}/rollback`;
  const { fingerprint } = await post<{ fingerprint: string }>(`${path}/preview`, {
    selection: {}
  });
  return post<WorkspaceRelease>(path, {
    selection: {},
    fingerprint,
    reason: 'Faulty',
    request_key: crypto.randomUUID()
  });
};
const following = { follows: 'releases' };

beforeEach(async () => {
  received = new Map();
  down = false;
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
  cookie = '';
  const session = await call('POST', '/auth/login', { username: 'admin', password });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  for (const code of ['web', 'app']) await post(`${base}/channels`, { code, label: code });
  const group = await post(`${base}/attribute-groups`, { code: 'main', label: 'Main' });
  typeId = (
    await post(`${base}/entity-types`, {
      code: 'item',
      label: 'Item',
      base_group_ids: [group.id]
    })
  ).id;
  title = (
    await post(`${base}/attributes`, {
      code: 'title',
      label: 'Title',
      type: 'text',
      config: {},
      group_ids: [group.id]
    })
  ).id;
  a = await newProduct('Chair');
  b = await newProduct('Table');
});
afterEach(() => db.core.close());

it('sends live data once on resume, as it is then, and other channels meanwhile', async () => {
  const web = await newTarget('web', 'web', DAILY);
  const app = await newTarget('app', 'app', DAILY);
  await pause();
  for (const name of ['One', 'Two', 'Three']) {
    await setTitle(a, name);
    await runLive(web, app);
  }
  expect(sent('web')).toEqual([]);
  expect(sent('app')).toHaveLength(3);
  expect((await runs()).map(run => [run.target, run.status, run.reason])).toEqual(
    Array(3).fill(['web', 'skipped', 'paused'])
  );
  expect(await waiting()).toEqual({ deliveries: 1, releases: 0, removals: 0 });
  await setTitle(a, 'Latest');
  await resume();
  expect(sent('web')).toEqual([['Latest', 'Table']]);
  expect(await waiting()).toEqual({ deliveries: 0, releases: 0, removals: 0 });
  // Nothing is left to be sent another time
  await pause();
  await resume();
  expect(sent('web')).toHaveLength(1);
});

it('holds back what was queued before the pause, and refuses to deliver by hand', async () => {
  const web = await newTarget('web', 'web');
  expect((await deliver(web)).status).toBe(200);
  await pause();
  await runJobs();
  expect(sent('web')).toEqual([]);
  expect((await deliver(web)).status).toBe(409);
  expect((await call('POST', `${base}/channels/web/deliver`)).status).toBe(409);
  await resume();
  expect(sent('web')).toEqual([['Chair', 'Table']]);
});

it('sends nothing on resume to a target that was turned off, or lost its schedule', async () => {
  const off = await newTarget('web', 'off');
  const other = await newTarget('web', 'other', DAILY);
  await deliver(off);
  await pause();
  await runLive(other);
  await json(call('PATCH', `${base}/channels/web/deliveries/${off.id}`, { enabled: false }));
  await json(call('PATCH', `${base}/channels/web/deliveries/${other.id}`, { live: null }));
  await resume();
  expect([sent('off'), sent('other')]).toEqual([[], []]);
});

it('takes archived records off on resume', async () => {
  const web = await newTarget('web', 'web');
  await deliver(web);
  await runJobs();
  await pause();
  await post(`${base}/entities/${a}/archive`, { reason: 'discontinued', when: 'now' });
  await runJobs();
  expect(sent('web')).toHaveLength(1);
  expect(await waiting()).toEqual({ deliveries: 0, releases: 0, removals: 1 });
  await resume();
  expect(sent('web')).toHaveLength(2);
  expect((await runs())[0]).toMatchObject({ delist: true, status: 'succeeded', records: 1 });
  expect((await db.listings.listed(web.id)).map(listing => listing.entity_id)).toEqual([b]);
});

it('has the fast path find what changed during the pause', async () => {
  const web = await newTarget('web', 'web', {
    fast_path: { fields: [title], key_fields: [] }
  });
  await deliver(web);
  await runJobs();
  const update = async () => {
    const schedule = await db.jobs.getScheduleByName(`delivery-fast:${web.id}`);
    await triggerSchedule(db, schedule!.id);
    await runJobs(3);
  };
  await pause();
  await setTitle(a, 'Cheaper');
  await update();
  expect(sent('web')).toHaveLength(1);
  await resume();
  await update();
  expect(sent('web')).toHaveLength(2);
  expect((await runs())[0]).toMatchObject({ fast_path: true, status: 'succeeded', records: 1 });
});

it('sends a release to the other channels, and to the paused one on resume', async () => {
  const web = await newTarget('web', 'web', following);
  const phone = await newTarget('app', 'phone', following);
  await pause();
  const release = await publish([web, phone], [a]);
  expect(release.state).toBe('publishing');
  expect([sent('web'), sent('phone')]).toEqual([[], [['Chair']]]);
  // It is left alone until then
  await runJobs();
  expect((await releaseOf(release.id)).revision).toBe(release.revision);
  expect(await waiting()).toEqual({ deliveries: 0, releases: 1, removals: 0 });
  await setTitle(a, 'Edited since');
  await resume();
  expect(sent('web')).toEqual([['Chair']]);
  expect(sent('phone')).toHaveLength(1);
  expect((await releaseOf(release.id)).state).toBe('published');
});

it('does not count a delivery that was held back as sent', async () => {
  const web = await newTarget('web', 'web', following);
  const { id } = await post<WorkspaceRelease>(releases, {
    name: 'Launch',
    selection: { entity_type_id: typeId, ids: [a] },
    options: { timing: { mode: 'now' }, targets: [web.id] }
  });
  await runJobs(3);
  const { revision } = await releaseOf(id);
  await post(`${releases}/${id}/confirm`, { revision });
  // Until its delivery is queued, and no further
  for (let pass = 0; pass < 10 && (await runs()).length === 0; pass++) await runJobs(1);
  expect((await runs())[0]).toMatchObject({ status: 'queued' });
  await pause();
  await runJobs();
  expect(sent('web')).toEqual([]);
  const held = await releaseOf(id);
  expect(held.state).toBe('scheduled');
  expect(held.published_at).toBeNull();
  // Nor as something a rollback could undo
  expect(await db.releases.sentTargets(held.channels[0]!.id)).toEqual([]);
  await resume();
  expect(sent('web')).toEqual([['Chair']]);
  expect((await releaseOf(id)).state).toBe('published');
});

it('lets a release that only waits for its channel be cancelled', async () => {
  const web = await newTarget('web', 'web', following);
  await pause();
  const release = await publish([web], [a]);
  expect(release.state).toBe('scheduled');
  expect((await act(release, 'cancel')).state).toBe('cancelled');
  await resume();
  expect(sent('web')).toEqual([]);
});

it('sends the oldest of two releases, and has the other checked again', async () => {
  const web = await newTarget('web', 'web', following);
  await pause();
  const first = await publish([web], [a], 'First');
  const second = await publish([web], [b], 'Second');
  expect((await waiting()).releases).toBe(2);
  await resume();
  expect(sent('web')).toEqual([['Chair']]);
  expect((await releaseOf(first.id)).state).toBe('published');
  const held = await releaseOf(second.id);
  expect(held.state).toBe('checked');
  await post(`${releases}/${held.id}/precheck`, {
    revision: held.revision,
    options: { timing: { mode: 'now' }, targets: [web.id] }
  });
  await runJobs(3);
  await act(await releaseOf(held.id), 'confirm');
  expect(sent('web')).toEqual([['Chair'], ['Table']]);
});

it('holds back a rollback, and tells what is live and what is next', async () => {
  const web = await newTarget('web', 'web', { ...following, rollback: 'empty' });
  const current = () =>
    json<{ live: Release[]; next: Release[] }>(
      call('GET', `${base}/channels/web/current-releases`)
    );
  expect(await current()).toEqual({ live: [], next: [] });
  const release = await publish([web], [a]);
  const [part] = release.channels;
  expect((await current()).live.map(({ id }) => id)).toEqual([part!.id]);
  await pause();
  const path = `${base}/channels/web/releases/${part!.id}/rollback`;
  const { fingerprint } = await post<{ fingerprint: string }>(`${path}/preview`, {
    selection: {}
  });
  const rollback = await post<Release>(path, {
    selection: {},
    fingerprint,
    reason: 'Faulty',
    request_key: crypto.randomUUID()
  });
  await runJobs();
  expect(sent('web')).toHaveLength(1);
  expect((await current()).next.map(({ id }) => id)).toEqual([rollback.id]);
  await resume();
  expect(sent('web')).toHaveLength(2);
  const { live, next } = await current();
  expect([live.map(({ id }) => id), next]).toEqual([[rollback.id], []]);
});

it('delivers to every target that takes live data, and tells which were left out', async () => {
  await newTarget('web', 'one');
  await newTarget('web', 'two');
  await newTarget('web', 'off', { enabled: false });
  await newTarget('web', 'frozen', following);
  const deliverAll = () =>
    post<{ started: ChannelRun[]; left_out: { target: string; reason: string }[] }>(
      `${base}/channels/web/deliver`
    );
  const { started, left_out } = await deliverAll();
  expect(started.map(run => run.target)).toEqual(['one', 'two']);
  expect(left_out.map(({ target, reason }) => [target, reason])).toEqual([
    ['frozen', 'follows_releases'],
    ['off', 'disabled']
  ]);
  expect((await deliverAll()).left_out.map(({ reason }) => reason)).toContain('in_progress');
  await runJobs();
  expect([sent('one').length, sent('two').length]).toEqual([1, 1]);
});

it('rolls back the other channels at once, and the paused one on resume', async () => {
  const tracked = { ...following, rollback: 'empty' };
  const web = await newTarget('web', 'web', tracked);
  const phone = await newTarget('app', 'phone', tracked);
  const release = await publish([web, phone], [a]);
  await pause();
  const { id } = await rollBack(release);
  await runJobs();
  expect([sent('web').length, sent('phone').length]).toEqual([1, 2]);
  expect((await releaseOf(id)).state).toBe('publishing');
  await resume();
  expect([sent('web').length, sent('phone').length]).toEqual([2, 2]);
  expect((await releaseOf(id)).state).toBe('published');
});

it('sends a rollback on resume that failed once before the pause', async () => {
  const web = await newTarget('web', 'web', { ...following, rollback: 'empty' });
  const release = await publish([web], [a]);
  down = true;
  const { id } = await rollBack(release);
  await runJobs(4);
  expect((await runs())[0]).toMatchObject({ status: 'queued', error: 'Out of reach' });
  await pause();
  down = false;
  await runJobs(2, true);
  expect((await runs())[0]).toMatchObject({ status: 'skipped', reason: 'paused' });
  expect(sent('web')).toHaveLength(1);
  await resume();
  expect(sent('web')).toHaveLength(2);
  expect((await releaseOf(id)).state).toBe('published');
});

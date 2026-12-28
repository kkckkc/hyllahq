import type { AuditEntry } from '../../api-types/src/auditContract';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { RecurringDefinition } from '../../api-types/src/recurringContract';
import type { Release, RollbackPreview } from '../../api-types/src/releasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
const daily = { type: 'daily', timeUtc: '04:00' } as const;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let product: string;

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
    definitions: [createReleaseJob(db), createDeliveryJob(db, config), createPublicationJob(db)],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'follows-worker',
    name: 'Follows worker',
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

const patch = (target: DeliveryTarget, body: Record<string, unknown>) =>
  call('PATCH', pathOf(target), body);

/** A target from before what it follows was chosen, which takes both. */
const undecidedTarget = async (name: string, more: Record<string, unknown> = {}) => {
  const target = await newTarget(name, more);
  const stored = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({ ...stored, follows: null });
  return target;
};

const undecided = () => json<{ id: string }[]>(call('GET', `${base}/undecided-deliveries`));

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${pathOf(target)}/runs`));

const newRelease = async () => {
  const release = await post<Release>(`${channel}/releases`, {
    name: 'Spring',
    locale: '',
    selection: { entity_type_id: typeId, ids: [product] }
  });
  await runJobs();
  return release;
};

const planned = (targets: DeliveryTarget[], timing: Record<string, unknown> = { mode: 'now' }) => ({
  name: 'Planned',
  locale: '',
  selection: { entity_type_id: typeId, ids: [product] },
  publication: { timing, targets: targets.map(target => target.id) }
});

const recurring = (targets: DeliveryTarget[]) => ({
  subject: {
    kind: 'release',
    channel: 'web',
    name: 'Weekly',
    locale: '',
    selection: { entity_type_id: typeId, record_filter: { match: 'all', conditions: [] } },
    targets: targets.map(target => target.id)
  },
  recurrence: daily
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
  typeId = (
    await post<{ id: string }>(`${base}/entity-types`, { code: 'product', label: 'Product' })
  ).id;
  product = (
    await post<{ id: string }>(`${base}/entities`, { entity_type_id: typeId, status: 'active' })
  ).id;
});

afterEach(() => db.core.close());

it('keeps live data and releases apart on one channel', async () => {
  const live = await newTarget('Feed');
  const released = await newTarget('Shop', { follows: 'releases' });
  expect(live.follows).toBe('live');
  expect(released.follows).toBe('releases');
  const release = await newRelease();

  expect(await refusal(call('POST', `${pathOf(released)}/run`, {}))).toEqual([
    400,
    'Shop follows releases and cannot be sent live data'
  ]);
  const cannot = [400, 'Feed follows live data and cannot be sent releases'];
  expect(await refusal(call('POST', `${pathOf(live)}/run`, { release_id: release.id }))).toEqual(
    cannot
  );
  expect(await refusal(call('POST', `${channel}/releases`, planned([released, live])))).toEqual(
    cannot
  );
  expect(await refusal(call('POST', `${base}/recurring`, recurring([live])))).toEqual(cannot);

  const plan = await post<Release>(`${channel}/releases`, planned([released]));
  await runJobs();
  const checked = await json<Release>(call('GET', `${channel}/releases/${plan.id}`));
  const { revision, options } = checked.publication!;
  expect(
    await refusal(
      call('POST', `${channel}/releases/${plan.id}/precheck`, {
        revision,
        options: { ...options, targets: [live.id] }
      })
    )
  ).toEqual(cannot);

  await post(`${pathOf(live)}/run`);
  await post(`${pathOf(released)}/run`, { release_id: release.id });
  await runJobs();
  expect(await runsOf(live)).toMatchObject([{ status: 'succeeded', release_id: null }]);
  expect(await runsOf(released)).toMatchObject([{ status: 'succeeded', release_id: release.id }]);

  // Archived records are taken off both
  await post(`${base}/entities/${product}/archive`, { reason: 'discontinued', when: 'now' });
  await runJobs();
  for (const target of [live, released]) {
    expect((await runsOf(target))[0]).toMatchObject({ status: 'succeeded', delist: true });
    expect(await db.listings.listed(target.id)).toEqual([]);
  }
});

it('settles what a target follows when it is made', async () => {
  const released = await newTarget('Shop', { follows: 'releases' });
  expect((await patch(released, { follows: 'live' })).status).toBe(400);
  expect((await patch(released, { recurrence: daily })).status).toBe(400);
  expect((await patch(released, { format: 'gdsn_xml' })).status).toBe(400);
  expect(
    await json(patch(released, { follows: 'releases', name: 'Store', recurrence: null }))
  ).toMatchObject({ name: 'Store', follows: 'releases' });
  const live = await newTarget('Feed', { recurrence: daily });
  expect((await patch(live, { follows: 'releases' })).status).toBe(400);
  expect(
    (
      await call('POST', `${channel}/deliveries`, {
        name: 'Both',
        method: 'file',
        follows: 'releases',
        recurrence: daily
      })
    ).status
  ).toBe(400);
  expect(await undecided()).toEqual([]);
});

it('lets an undecided target take both until it follows releases', async () => {
  const target = await undecidedTarget('Both', { recurrence: daily });
  expect(await undecided()).toEqual([
    { id: target.id, channel: 'web', name: 'Both', format: 'json' }
  ]);
  expect(await json(patch(target, { name: 'Shop' }))).toMatchObject({
    follows: null,
    recurrence: daily
  });
  const release = await newRelease();
  await post(`${pathOf(target)}/run`);
  expect((await patch(target, { follows: 'releases' })).status).toBe(409);
  await runJobs();
  await post(`${pathOf(target)}/run`, { release_id: release.id });
  await runJobs();
  expect((await runsOf(target)).map(run => run.status)).toEqual(['succeeded', 'succeeded']);

  // The schedule started a delivery that had not begun when the choice was made
  const schedule = await db.jobs.getScheduleByName(`delivery:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  const held = await db.listings.listed(target.id);
  expect(await json(patch(target, { follows: 'releases' }))).toMatchObject({
    follows: 'releases',
    recurrence: null
  });
  await runJobs();
  expect(await runsOf(target)).toHaveLength(2);
  expect(await db.listings.listed(target.id)).toEqual(held);
  expect(await db.jobs.getScheduleByName(`delivery:${target.id}`)).toBeNull();
  expect(await undecided()).toEqual([]);

  const log = await json<{ items: AuditEntry[] }>(
    call('GET', `${base}/audit?kind=delivery_target`)
  );
  expect(log.items).toMatchObject([
    {
      target_id: target.id,
      target_label: 'Shop',
      action: 'update',
      old_value: { follows: null, recurrence: daily },
      new_value: { follows: 'releases', recurrence: null }
    }
  ]);
});

it('keeps a target from following live data while releases are planned for it', async () => {
  const target = await undecidedTarget('Both');
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const plan = await post<Release>(
    `${channel}/releases`,
    planned([target], { mode: 'scheduled', at })
  );
  await runJobs();
  const pathOfPlan = `${channel}/releases/${plan.id}`;
  const checked = await json<Release>(call('GET', pathOfPlan));
  await post(`${pathOfPlan}/confirm`, { revision: checked.publication!.revision });
  await runJobs();
  expect(await refusal(patch(target, { follows: 'live' }))).toEqual([
    409,
    'The target cannot follow live data while the release Planned is to be sent to it'
  ]);
  const confirmed = await json<Release>(call('GET', pathOfPlan));
  await post(`${pathOfPlan}/cancel`, { revision: confirmed.publication!.revision });

  const repeated = await post<RecurringDefinition>(`${base}/recurring`, recurring([target]));
  expect(await refusal(patch(target, { follows: 'live' }))).toEqual([
    409,
    'The target cannot follow live data while the recurring release Weekly is to be sent to it'
  ]);
  await json(call('DELETE', `${base}/recurring/${repeated.id}`));
  expect(await json(patch(target, { follows: 'live' }))).toMatchObject({ follows: 'live' });
});

it('rolls nothing back on a target that follows live data', async () => {
  const target = await undecidedTarget('Both', { rollback: 'empty' });
  const release = await newRelease();
  await post(`${pathOf(target)}/run`, { release_id: release.id });
  await runJobs();
  const preview = () =>
    post<RollbackPreview>(`${channel}/releases/${release.id}/rollback/preview`, { selection: {} });
  expect((await preview()).blockers).toBe(0);
  await json(patch(target, { follows: 'live' }));
  expect((await preview()).rows).toMatchObject([
    { target_id: target.id, blocker: 'target_unavailable' }
  ]);
});

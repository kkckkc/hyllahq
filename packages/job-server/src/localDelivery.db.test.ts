import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type {
  ReleaseRollback,
  WorkspaceRelease
} from '../../api-types/src/workspaceReleasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

// Without the key that credentials are encrypted with
const configWith = (folder: string) =>
  loadServerConfig({ JWT_SECRET: 'x'.repeat(32), DEV_DELIVERY_DIR: folder });
const base = '/workspaces/default';
const deliveries = `${base}/channels/web/deliveries`;

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let stock: string;
let chair: string;
let lamp: string;
let typeId: string;
let folder: string;
let config: ReturnType<typeof configWith>;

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

const runJobs = async (passes = 3) => {
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config),
      createFastPathJob(db, config),
      createLiveDeliveryJob(db),
      createReleaseJob(db),
      createPublicationJob(db, config)
    ],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'local-worker',
    name: 'Local worker',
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

/** Starts the app again, with another folder or none. */
const start = (dir: string) => {
  config = configWith(dir);
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

const newTarget = (overrides: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(deliveries, { name: 'Shop', method: 'local', ...overrides });

const deliver = async (target: DeliveryTarget) => {
  await post(`${deliveries}/${target.id}/run`, {});
  await runJobs();
};

const latestOf = async (target: DeliveryTarget) =>
  (await json<DeliveryRun[]>(call('GET', `${deliveries}/${target.id}/runs`)))[0]!;

/** What the latest delivery wrote. */
const written = async (target: DeliveryTarget) => {
  const { written_path } = await latestOf(target);
  return readFile(written_path!, 'utf8');
};

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'hyllahq-local-'));
  db = await createTestDatabase();
  const password = 'correct horse';
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  start(folder);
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
  await create({ parent_id: chair, axis_values: { [colour]: 'red' } });
  await create({ parent_id: chair, axis_values: { [colour]: 'blue' } });
  lamp = await create({});
  await set(lamp, name, 'Lamp');
  await set(lamp, stock, 7);
});

afterEach(async () => {
  await db.core.close();
  await rm(folder, { recursive: true, force: true });
});

const own = (target: DeliveryTarget) => join('targets', 'default', 'web', target.id);

it('is offered only with a folder', async () => {
  const methods = () => json<string[]>(call('GET', `${base}/delivery-methods`));
  expect(await methods()).toContain('local');
  start('');
  expect(await methods()).not.toContain('local');
  expect(await methods()).toContain('sftp');
  const refused = await call('POST', deliveries, { name: 'Shop', method: 'local' });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({
    message: expect.stringContaining('DEV_DELIVERY_DIR')
  });
});

it('takes no credential, and no folder outside its own', async () => {
  const status = async (more: Record<string, unknown>) =>
    (await call('POST', deliveries, { name: 'Shop', method: 'local', ...more })).status;
  expect(await status({ secret: 'secret' })).toBe(400);
  expect(await status({ config: { path: '../elsewhere' } })).toBe(400);
  expect(await status({ config: { path: '/etc' } })).toBe(400);
  expect(await newTarget()).toMatchObject({ has_secret: false, config: {} });
});

it('writes a full delivery to a folder of its own, or to a subfolder', async () => {
  const target = await newTarget();
  await deliver(target);
  const run = await latestOf(target);
  expect(run).toMatchObject({ status: 'succeeded', records: 3 });
  const names = await readdir(join(folder, own(target)));
  expect(names).toEqual([expect.stringMatching(/^web-\d{4}-\d\d-\d\d-\d{6}\.json$/)]);
  expect(run.written_path!.endsWith(join(own(target), names[0]!))).toBe(true);
  const rows = JSON.parse(await written(target)) as { entity_id: string; values: object }[];
  expect(rows).toHaveLength(3);
  expect(Object.keys(rows.find(row => row.entity_id === lamp)!.values).sort()).toEqual([
    'name',
    'stock'
  ]);

  const csv = await newTarget({ name: 'Csv', format: 'csv', config: { path: 'shop/files' } });
  await deliver(csv);
  expect(await readdir(join(folder, 'shop/files'))).toEqual([expect.stringMatching(/\.csv$/)]);
  expect(await written(csv)).toContain('entity_id,level,colour,name,stock');
});

it('writes price and stock updates, and removals', async () => {
  const target = await newTarget({ fast_path: { fields: [stock], key_fields: [] } });
  await deliver(target);
  await set(lamp, stock, 6);
  const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  await runJobs();
  const updated = await latestOf(target);
  expect(updated).toMatchObject({ fast_path: true, status: 'succeeded' });
  expect(updated.written_path).toContain(`update-v1-${updated.id}.json`);
  expect(JSON.parse(await written(target))).toMatchObject({
    operations: [{ operation: 'update', entity_id: lamp, values: { stock: 6 } }]
  });

  await json(
    call('POST', `${base}/entities/${lamp}/archive`, { reason: 'discontinued', when: 'now' })
  );
  await runJobs();
  const removed = await latestOf(target);
  expect(removed).toMatchObject({ delist: true, status: 'succeeded' });
  expect(removed.written_path).toContain(`delist-v1-${removed.id}.json`);
  expect(await written(target)).toContain(lamp);
});

it('writes releases and their rollbacks', async () => {
  const target = await newTarget({ follows: 'releases', rollback: 'empty' });
  const releases = `${base}/releases`;
  const publish = async () => {
    const { id } = await post<WorkspaceRelease>(releases, {
      name: 'Launch',
      selection: { entity_type_id: typeId, ids: [lamp] },
      options: { timing: { mode: 'now' }, targets: [target.id] }
    });
    await runJobs();
    const { revision } = await json<WorkspaceRelease>(call('GET', `${releases}/${id}`));
    await post(`${releases}/${id}/confirm`, { revision });
    await runJobs(10);
    return id;
  };
  await publish();
  expect(await written(target)).toContain('Lamp');
  await set(lamp, name, 'Desk lamp');
  const second = await publish();
  expect(await written(target)).toContain('Desk lamp');

  const { fingerprint } = await post<ReleaseRollback>(`${releases}/${second}/rollback/preview`, {
    selection: {}
  });
  await post(`${releases}/${second}/rollback`, {
    selection: {},
    fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Wrong name'
  });
  await runJobs(10);
  const run = await latestOf(target);
  expect(run.written_path).toContain(`rollback-v1-${run.id}.json`);
  expect(await written(target)).not.toContain('Desk lamp');
});

it('sends nothing without a folder, says why, and can be paused and deleted', async () => {
  const target = await newTarget({ fast_path: { fields: [stock], key_fields: [] } });
  await deliver(target);
  start('');
  await deliver(target);
  const failed = await latestOf(target);
  expect(failed).toMatchObject({
    status: 'failed',
    written_path: null,
    error: expect.stringContaining('DEV_DELIVERY_DIR is not set')
  });

  // An update is not even tried, so that the history does not fill up
  await set(lamp, stock, 6);
  const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  await runJobs();
  expect((await latestOf(target)).id).toBe(failed.id);

  const path = `${deliveries}/${target.id}`;
  expect((await call('PATCH', path, { method: 'local', name: 'Other' })).status).toBe(400);
  expect(await json(call('PATCH', path, { enabled: false }))).toMatchObject({ enabled: false });
  expect(await json(call('GET', deliveries))).toHaveLength(1);
  await json(call('DELETE', path));
  expect(await json(call('GET', deliveries))).toEqual([]);
});

import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { Notification } from '../../api-types/src/notificationsContract';
import type { Release } from '../../api-types/src/releasesContract';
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
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  PUBLIC_APP_URL: 'https://pim.example.com'
});
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
const live = { recurrence: { type: 'daily', timeUtc: '04:00' } };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let nameId: string;
let priceId: string;
let chair: string;
let table: string;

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

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createLiveDeliveryJob(db),
      createDeliveryJob(db, config),
      createReleaseJob(db),
      createPublicationJob(db, config)
    ],
    now: () => new Date(Date.now() + 10_000),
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
  for (let pass = 0; pass < 4; pass++) {
    await server.poll();
    await server.idle();
  }
};

const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
const automatic = (name: string) => ({ name, source: { type: 'automatic' } });
/** All that Google requires, with a title and a price that are fields of the channel. */
const columns = [
  automatic('title'),
  automatic('price'),
  text('description', 'About it'),
  text('link', 'https://shop.example/p'),
  text('image_link', 'https://shop.example/p.jpg'),
  text('availability', 'in_stock')
];
const withoutPrice = columns.filter(({ name }) => name !== 'price');

const newTarget = (more: Record<string, unknown> = {}) =>
  call('POST', `${channel}/deliveries`, {
    name: 'Shopping',
    method: 'file',
    format: 'google_xml',
    locale: '',
    output_template: columns,
    ...more
  });
const pathOf = ({ id }: DeliveryTarget) => `${channel}/deliveries/${id}`;
const patch = (target: DeliveryTarget, body: unknown) => call('PATCH', pathOf(target), body);
const get = async ({ id }: DeliveryTarget) =>
  (await json<DeliveryTarget[]>(call('GET', `${channel}/deliveries`))).find(
    target => target.id === id
  )!;
const latestRun = async (target: DeliveryTarget) =>
  (await json<DeliveryRun[]>(call('GET', `${pathOf(target)}/runs`)))[0]!;
const trigger = async ({ id }: DeliveryTarget) => {
  const delivery = await db.liveDeliveries.getDeliveryOfTarget(id);
  await triggerSchedule(db, (await db.jobs.getScheduleByName(`live-delivery:${delivery!.id}`))!.id);
  await runJobs();
};
const mapFields = (fields: Record<string, string>) =>
  json(
    call('PATCH', channel, {
      attribute_mappings: Object.entries(fields).map(([target_field, attribute_id]) => ({
        attribute_id,
        target_field
      }))
    })
  );

const expectRefused = async (response: Response | Promise<Response>, ...missing: string[]) => {
  const refused = await response;
  expect(refused.status).toBe(400);
  const body = (await refused.json()) as { message: string; data: unknown };
  expect(body.data).toEqual({ missing_sources: missing });
  for (const name of missing) expect(body.message).toContain(name);
};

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
  cookie = '';
  const session = await call('POST', '/auth/login', { username: 'admin', password });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: [] });
  const group = await post(`${base}/attribute-groups`, { code: 'basic', label: 'Basic' });
  const attribute = async (code: string) =>
    (
      await post(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  nameId = await attribute('name');
  priceId = await attribute('cost');
  typeId = (
    await post(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    })
  ).id;
  const create = async (name: string, price?: string) => {
    const { id } = await post(`${base}/entities`, { entity_type_id: typeId, status: 'active' });
    const set = (attribute: string, value: string) =>
      json(call('PUT', `${base}/entities/${id}/values/${attribute}/*/*/*`, { value }));
    await set(nameId, name);
    if (price !== undefined) await set(priceId, price);
    return id;
  };
  chair = await create('Chair', '10.00 SEK');
  table = await create('Table');
});

afterEach(async () => {
  await db.core.close();
});

it('saves a target that lacks sources, and holds it until it has them', async () => {
  await expectRefused(newTarget({ live }), 'title', 'price');
  const target = await json<DeliveryTarget>(newTarget());
  // What only some products need, as availability_date, is not among them
  expect(target.missing_sources).toEqual(['title', 'price']);
  await expectRefused(call('POST', `${pathOf(target)}/run`, {}), 'title', 'price');
  await expectRefused(patch(target, { live }), 'title', 'price');
  expect(await get(target)).toMatchObject({ live: null, last_run: null });
  expect(await post(`${channel}/deliver`)).toMatchObject({
    started: [],
    left_out: [{ target_id: target.id, reason: 'missing_sources' }]
  });

  await mapFields({ title: nameId, price: priceId });
  expect((await get(target)).missing_sources).toEqual([]);
  expect((await patch(target, { live })).status).toBe(200);
  await post(`${pathOf(target)}/run`);
  await runJobs();
  // The product without a price is held back on its own
  const run = await latestRun(target);
  expect(run).toMatchObject({ status: 'succeeded', records: 1, rejected_records: 1 });
  expect(await json(call('GET', `${pathOf(target)}/runs/${run.id}/rejections`))).toMatchObject({
    items: [{ entity_id: table, field: 'price', reason: { code: 'required' } }]
  });
});

it('keeps an automatic target that loses a source, and tells why its runs fail', async () => {
  await mapFields({ title: nameId, price: priceId });
  const target = await json<DeliveryTarget>(newTarget({ live }));
  await mapFields({ title: nameId });
  // The layout follows the attribute, so it is the layout that lets go of it
  expect((await get(target)).missing_sources).toEqual([]);
  await json(patch(target, { output_template: withoutPrice }));
  expect(await get(target)).toMatchObject({
    enabled: true,
    live: { paused: false },
    missing_sources: ['price']
  });

  for (let round = 0; round < 2; round++) {
    await trigger(target);
    const run = await latestRun(target);
    expect(run).toMatchObject({ status: 'failed', reason: 'missing_sources', rejected_records: 0 });
    expect(run.error).toContain('price');
  }
  const { items } = await json<{ items: Notification[] }>(call('GET', `${base}/notifications`));
  expect(items).toHaveLength(1);

  // How it is updated can still be changed, but once paused it waits
  const hourly = { recurrence: { type: 'daily', timeUtc: '05:00' } };
  expect((await patch(target, { live: hourly })).status).toBe(200);
  await json(patch(target, { enabled: false }));
  await expectRefused(patch(target, { enabled: true }), 'price');
  expect((await get(target)).enabled).toBe(false);
  const mended = { enabled: true, output_template: [...withoutPrice, text('price', '1.00 SEK')] };
  expect(await json(patch(target, mended))).toMatchObject({
    enabled: true,
    live: { paused: false },
    missing_sources: []
  });
});

it('finds that a template of the channel is gone', async () => {
  const setTemplates = (...fields: string[]) =>
    json(
      call('PATCH', channel, {
        templates: fields.map(target_field => ({
          target_field,
          template: '{name}',
          locale_templates: {}
        }))
      })
    );
  await setTemplates('title', 'price');
  const target = await json<DeliveryTarget>(newTarget({ live }));
  await setTemplates('title');
  expect(await get(target)).toMatchObject({
    missing_sources: ['price'],
    live: { paused: false }
  });
  await trigger(target);
  expect(await latestRun(target)).toMatchObject({ status: 'failed', reason: 'missing_sources' });
});

it('tells once per target in the check of a release, and sends the others', async () => {
  await mapFields({ title: nameId });
  const feed = await json<DeliveryTarget>(newTarget({ follows: 'releases' }));
  const file = await json<DeliveryTarget>(
    newTarget({ name: 'File', format: 'json', follows: 'releases', output_template: null })
  );
  const { id } = await post<Release>(`${channel}/releases`, {
    name: 'Spring',
    locale: '',
    selection: { entity_type_id: typeId, ids: [chair, table] },
    publication: { timing: { mode: 'now' }, targets: [feed.id, file.id] }
  });
  await runJobs();
  const release = await json<Release>(call('GET', `${channel}/releases/${id}`));
  const targetOf = (target: DeliveryTarget) =>
    release.publication!.targets.find(one => one.id === target.id);
  expect(targetOf(feed)).toMatchObject({
    status: 'failed',
    problem: 'missing_sources',
    missing_sources: ['price']
  });
  expect(targetOf(file)).toMatchObject({ status: 'pending', records: 2, missing_sources: [] });
  const { issues } = await json<{ issues: { target_id: string | null }[] }>(
    call('GET', `${base}/releases/${release.release.id}/precheck`)
  );
  expect(issues.filter(issue => issue.target_id === feed.id)).toEqual([]);
});

import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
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
import { PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let attribute: string;
let product: string;
let draft: string;
let variant: string;
let draftVariant: string;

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

const runJobs = async (releaseJob = createReleaseJob(db)) => {
  const server = createJobServer({
    db,
    definitions: [releaseJob, createDeliveryJob(db, config)],
    id: 'release-worker',
    name: 'Release worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const setName = (value: string) =>
  json(call('PUT', `${base}/entities/${product}/values/${attribute}/en/*`, { value }));

const createRelease = (ids?: string[]) =>
  post<Release>(`${channel}/releases`, {
    name: 'December',
    locale: 'en',
    selection: { entity_type_id: typeId, ...(ids ? { ids } : { filter: {} }) }
  });

const releaseOf = (id: string) => json<Release>(call('GET', `${channel}/releases/${id}`));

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
  for (const code of ['en', 'sv']) {
    await post(`${base}/locales`, { code, label: code });
  }
  await post(channel.replace(/\/web$/, ''), {
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv'],
    syndication_level: 1
  });
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  const createAttribute = (code: string, localizable = false) =>
    post<{ id: string }>(`${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [group.id],
      localizable
    });
  attribute = (await createAttribute('name', true)).id;
  const size = (await createAttribute('size')).id;
  const type = await post<{ id: string; default_family_id: string }>(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  typeId = type.id;
  const definition = await post<{ id: string }>(
    `${base}/families/${type.default_family_id}/variant-definitions`,
    { code: 'sizes', label: 'Sizes', levels: [{ axes: [size], attributes: [] }] }
  );
  const createEntity = async (input: Record<string, unknown>) =>
    (await post<{ id: string }>(`${base}/entities`, { entity_type_id: typeId, ...input })).id;
  product = await createEntity({ status: 'active', variant_definition_id: definition.id });
  draft = await createEntity({ status: 'draft' });
  variant = await createEntity({
    status: 'active',
    parent_id: product,
    axis_values: { [size]: 'S' }
  });
  draftVariant = await createEntity({
    status: 'draft',
    parent_id: product,
    axis_values: { [size]: 'L' }
  });
  await setName('Before request');
});

afterEach(async () => {
  await db.core.close();
  cookie = '';
});

it('captures when the job runs and sends the same rows after records and channel shaping change', async () => {
  const release = await createRelease([product, draft]);
  expect(release.status).toBe('queued');
  await setName('Before capture');
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({
    status: 'ready',
    selected_products: 2,
    excluded_products: 1,
    records: 1,
    captured_at: expect.any(String)
  });
  expect(await json<Release[]>(call('GET', `${channel}/releases?status=ready&locale=sv`))).toEqual(
    []
  );

  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en'
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  expect(run.release_id).toBe(release.id);
  await setName('After capture');
  await json(call('PATCH', channel, { syndication_level: 0 }));
  await runJobs();

  const download = async (runId: string) =>
    json<{ entity_id: string; values: Record<string, unknown> }[]>(
      call('GET', `${delivery}/runs/${runId}/file`)
    );
  const frozen = await download(run.id);
  expect(frozen).toMatchObject([{ entity_id: variant, values: { [attribute]: 'Before capture' } }]);
  expect(frozen.map(row => row.entity_id)).not.toContain(draftVariant);

  const live = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs();
  expect(await download(live.id)).toContainEqual(
    expect.objectContaining({ entity_id: product, values: { [attribute]: 'After capture' } })
  );

  const mismatched = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Swedish',
    method: 'file',
    locale: 'sv'
  });
  expect(
    (await call('POST', `${channel}/deliveries/${mismatched.id}/run`, { release_id: release.id }))
      .status
  ).toBe(400);
});

it('resolves filter selections and reports a failed capture when no active rows are eligible', async () => {
  const filtered = await createRelease();
  await runJobs();
  expect(await releaseOf(filtered.id)).toMatchObject({
    status: 'ready',
    selected_products: 2,
    records: 1
  });
  const empty = await createRelease([draft]);
  await runJobs();
  expect(await releaseOf(empty.id)).toMatchObject({
    status: 'failed',
    captured_at: null,
    error: 'The selection has no active records that this channel exports'
  });
});

it('fails a queued release delivery when the target locale changes', async () => {
  const release = await createRelease([product]);
  await runJobs();
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en'
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await json(call('PATCH', delivery, { locale: 'sv' }));
  await runJobs();
  expect(await json<DeliveryRun[]>(call('GET', `${delivery}/runs`))).toMatchObject([
    { id: run.id, status: 'failed', file_id: null, release_id: release.id }
  ]);
});

it('leaves no snapshot when the user cancels before the worker commits', async () => {
  const release = await createRelease([product]);
  const request = await db.releases.getRequest('default', release.id);
  const original = db.core.readSnapshot;
  db.core.readSnapshot = async work => {
    const result = await original(work);
    await db.jobs.requestCancel(request!.job_run_id, new Date());
    return result;
  };
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({ status: 'cancelled', captured_at: null });
});

it('does not expose release metadata or files to users limited to a locale', async () => {
  const release = await createRelease([product]);
  await runJobs();
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en'
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await runJobs();

  const adminCookie = cookie;
  const now = new Date();
  const user = await db.auth.createUser({
    id: 'release-viewer',
    username: 'release-viewer',
    email: null,
    display_name: 'Viewer',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'viewer', catalogs: [], locales: ['en'], attribute_groups: [] }],
      now
    )
  );
  const session = await call('POST', '/auth/login', {
    username: 'release-viewer',
    password: 'correct horse'
  });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  expect((await call('GET', `${channel}/releases`)).status).toBe(403);
  expect((await call('GET', `${channel}/releases/${release.id}`)).status).toBe(403);
  expect(await json<DeliveryRun[]>(call('GET', `${delivery}/runs`))).toMatchObject([
    { id: run.id, release_id: null, can_download: false }
  ]);
  expect((await call('GET', `${delivery}/runs/${run.id}/file`)).status).toBe(403);

  cookie = adminCookie;
  const pending = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  const queuedTarget = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({ ...queuedTarget, owner_user_id: user.id });
  await runJobs();
  expect(await db.deliveries.getRun(target.id, pending.id)).toMatchObject({
    status: 'failed',
    file_id: null,
    error: 'The delivery owner no longer has workspace-wide record access'
  });
});

it('reuses committed output when a worker retries after capture', async () => {
  const release = await createRelease([product]);
  const request = await db.releases.getRequest('default', release.id);
  const original = createReleaseJob(db);
  await runJobs({
    ...original,
    handler: async context => {
      await original.handler(context);
      throw new PermanentJobError('The worker stopped before settling the capture');
    }
  });
  const captured = await releaseOf(release.id);
  expect(captured.status).toBe('ready');
  const snapshot = await db.releases.readSnapshot('default', 'web', 'en', release.id);
  await setName('Change before retry');
  expect(await db.jobs.resumeRun(request!.job_run_id, new Date())).toBe(true);
  await runJobs();
  expect(await releaseOf(release.id)).toEqual(captured);
  expect(await db.releases.readSnapshot('default', 'web', 'en', release.id)).toBe(snapshot);
});

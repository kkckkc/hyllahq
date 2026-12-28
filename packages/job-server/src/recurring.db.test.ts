import type { Notification } from '../../api-types/src/notificationsContract';
import type { RecurringDefinition, RecurringRun } from '../../api-types/src/recurringContract';
import type {
  PublicationVersion,
  WorkspacePublication
} from '../../api-types/src/workspacePublicationsContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createRecurringJob } from '@hyllahq/server/domain/recurring/recurringJob';
import { createPublicationApplyJob } from '@hyllahq/server/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '@hyllahq/server/domain/workspacePublications/publicationCaptureJob';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const recurring = `${base}/recurring`;
const password = 'correct horse';
const storage = createMemoryStorage();
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let nameId: string;
let shirt: string;
let publication: WorkspacePublication;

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

const poll = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createRecurringJob(db),
      createPublicationCaptureJob(db),
      createPublicationApplyJob(db, storage)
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
  await server.poll();
  await server.idle();
};
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const settle = async () => {
  for (let round = 0; round < 3; round++) {
    await poll();
    pass(3_000);
  }
};

const setName = (entity: string, value: string) =>
  json(call('PUT', `${base}/entities/${entity}/values/${nameId}/en/*/*`, { value }));

const bodyOf = (more: Record<string, unknown> = {}) => ({
  subject: { kind: 'publication', publication_id: publication.id },
  recurrence: { type: 'daily', timeUtc: '04:00' },
  ...more
});
const create = (more?: Record<string, unknown>) =>
  post<RecurringDefinition>(recurring, bodyOf(more));
/** Changes what is published. */
const select = (selection: Record<string, unknown>) =>
  json(
    call('PUT', `${base}/publications/${publication.id}`, {
      name: publication.name,
      selections: [{ entity_type_id: typeId, ...selection }]
    })
  );
const definitionOf = async (id: string) =>
  (await json<RecurringDefinition[]>(call('GET', recurring))).find(one => one.id === id)!;
const runsOf = async (id: string) =>
  (await json<{ items: RecurringRun[]; total: number }>(call('GET', `${recurring}/${id}/runs`)))
    .items;
/** Runs it now and gives what came of it. */
const run = async (id: string) => {
  await post(`${recurring}/${id}/run`);
  await settle();
  return (await runsOf(id))[0]!;
};
const inbox = async (cookie: string) =>
  (await json<{ items: Notification[] }>(callAs(cookie, 'GET', `${base}/notifications`))).items;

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
  return { role: role.id, cookie: await login(username) };
};
const PUBLISHER = ['workspace.view', 'data.view', 'schema.edit'];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Intervals follow the clock, so a run could otherwise be due in the middle of a test
  vi.setSystemTime(Date.UTC(2026, 0, 5, 12));
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    storage,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const code of ['en', 'sv']) await post(`${base}/locales`, { code, label: code });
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
  shirt = (await post(`${base}/entities`, { entity_type_id: typeId, status: 'active' })).id;
  await setName(shirt, 'Shirt');
  await post('/workspaces', { id: 'shop', name: 'Shop' });
  publication = await post<WorkspacePublication>(`${base}/publications`, {
    target_workspace: 'shop',
    name: 'Franchise',
    selections: [{ entity_type_id: typeId, filter: {} }]
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await db.core.close();
});

it('publishes when it is due, tells its owner, and skips it while nothing changes', async () => {
  const made = await create({ recurrence: { type: 'interval', minutes: 5 } });
  expect(made).toMatchObject({ paused: false, latest_run: null, owner: { name: 'admin' } });
  pass(5 * 60_000);
  await settle();
  expect(await runsOf(made.id)).toMatchObject([
    { status: 'published', reason: null, version: 1, matched: 1, sent: 1 }
  ]);
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Blue shirt');
  expect(await run(made.id)).toMatchObject({ status: 'published', version: 2 });
  expect((await definitionOf(made.id)).latest_run).toMatchObject({ status: 'published' });
  expect((await inbox(admin)).map(item => item.title).sort()).toEqual([
    '“Franchise” was published on schedule',
    '“Franchise” was published on schedule',
    '“Franchise” was skipped this time'
  ]);
  const schedules = await db.jobs.listSchedules();
  expect(schedules.map(one => one.name)).toEqual([`recurring:${made.id}`]);
});

it('publishes unchanged records when asked to', async () => {
  const made = await create({ run_unchanged: true });
  expect(await run(made.id)).toMatchObject({ status: 'published', version: 1 });
  expect(await run(made.id)).toMatchObject({ status: 'published', version: 2 });
});

it('fails when a condition is about something that has gone', async () => {
  await post(`${base}/catalogs`, { code: 'season', label: 'Season' });
  const conditions = [{ field: 'catalog', op: 'none_of', values: ['season'] }];
  await select({ record_filter: { match: 'all', conditions } });
  const made = await create();
  expect((await call('DELETE', `${base}/catalogs/season`)).ok).toBe(true);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'broken_criteria' });
  const { items } = await db.jobs.listRuns({ status: 'failed', limit: 10, offset: 0 });
  expect(items.map(item => item.error)).toEqual(['The run failed: broken_criteria']);
  expect((await inbox(admin)).map(item => item.kind)).toEqual(['recurring.failed']);
});

it('records a run that was given up when the next one runs', async () => {
  const made = await create();
  await post(`${recurring}/${made.id}/run`);
  const { items } = await db.jobs.listRuns({ limit: 1, offset: 0 });
  const now = new Date();
  await db.core.transaction(async tx => {
    await tx.jobs.claimRun({
      jobTypes: ['recurring.run'],
      workerId: 'gone',
      leaseToken: 'gone',
      now,
      leaseExpiresAt: now
    });
    await tx.jobs.releaseExpiredRun(items[0]!.id, now, null, 'Worker lease expired');
  });
  pass(1_000);
  await run(made.id);
  expect((await runsOf(made.id)).map(one => [one.status, one.reason])).toEqual([
    ['published', null],
    ['failed', 'error']
  ]);
});

it('pauses when its owner loses access, until someone else takes it over', async () => {
  const owner = await addUser('owner', PUBLISHER);
  const made = await json<RecurringDefinition>(callAs(owner.cookie, 'POST', recurring, bodyOf()));
  expect(made.owner.name).toBe('owner');
  await db.core.transaction(tx => tx.workspaces.setMemberRoles('default', 'owner', [], new Date()));
  const workspaceAdmin = await addUser('boss', [...PUBLISHER, 'members.manage']);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'owner_access' });
  expect(await definitionOf(made.id)).toMatchObject({
    paused: true,
    pause_reason: 'owner_access',
    next_run_at: null
  });
  expect((await inbox(workspaceAdmin.cookie)).map(item => item.title)).toEqual([
    'The recurring “Franchise” was paused'
  ]);
  const resumed = await json<RecurringDefinition>(
    callAs(workspaceAdmin.cookie, 'POST', `${recurring}/${made.id}/resume`)
  );
  expect(resumed).toMatchObject({ paused: false, pause_reason: null, owner: { name: 'boss' } });
  expect(await run(made.id)).toMatchObject({ status: 'published' });
});

it('is paused and resumed by hand, keeping its owner, and shows what the Jobs page did', async () => {
  const made = await create();
  const other = await addUser('other', PUBLISHER);
  const act = (what: string) =>
    json<RecurringDefinition>(callAs(other.cookie, 'POST', `${recurring}/${made.id}/${what}`));
  expect(await act('pause')).toMatchObject({ paused: true, pause_reason: null });
  expect(await act('resume')).toMatchObject({ paused: false, owner: { name: 'admin' } });
  const schedule = (await db.jobs.getScheduleByName(`recurring:${made.id}`))!;
  await json(call('PATCH', `/jobs/schedules/${schedule.id}`, { enabled: false }));
  expect(await definitionOf(made.id)).toMatchObject({ paused: true });
  const edited = await json<RecurringDefinition>(
    callAs(other.cookie, 'PUT', `${recurring}/${made.id}`, bodyOf({ run_unchanged: true }))
  );
  expect(edited).toMatchObject({
    paused: true,
    owner: { name: 'other' },
    run_unchanged: true
  });
});

it('is refused to those who may not publish, and to tokens', async () => {
  const viewer = await addUser('viewer', ['workspace.view', 'data.view']);
  expect((await callAs(viewer.cookie, 'POST', recurring, bodyOf())).status).toBe(403);
  expect((await callAs(viewer.cookie, 'GET', recurring)).status).toBe(403);
  const made = await create();
  for (const what of ['pause', 'resume', 'run']) {
    expect((await callAs(viewer.cookie, 'POST', `${recurring}/${made.id}/${what}`)).status).toBe(
      403
    );
  }
  const { token } = await post<{ token: string }>('/auth/tokens', {
    workspace: 'default',
    name: 'CI',
    capabilities: PUBLISHER
  });
  const response = await app.request(`/api${recurring}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(bodyOf())
  });
  expect(response.status).toBe(403);
  const other = { subject: { kind: 'publication', publication_id: 'none' } };
  expect((await call('POST', recurring, bodyOf(other))).status).toBe(404);
  expect((await call('POST', `/workspaces/shop/recurring/${made.id}/run`)).status).toBe(404);
});

it('takes its schedule with it when it is deleted', async () => {
  const made = await create();
  await run(made.id);
  await json(call('DELETE', `${recurring}/${made.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
});

it('makes versions of a workspace publication, applied when that is automatic', async () => {
  const subject = { kind: 'publication', publication_id: publication.id };
  const recurrence = { type: 'weekdays', weekdaysUtc: [1, 3], timeUtc: '04:00' };
  const made = await post<RecurringDefinition>(recurring, { subject, recurrence });
  expect(made).toMatchObject({ subject, recurrence });
  expect((await call('POST', recurring, { subject, recurrence })).status).toBe(409);
  await post(`/workspaces/shop/subscriptions/${publication.id}/accept`, { auto_apply: true });

  expect(await run(made.id)).toMatchObject({ status: 'published', version: 1, sent: 1 });
  const versions = `${base}/publications/${publication.id}/versions`;
  expect(await json<PublicationVersion[]>(call('GET', versions))).toMatchObject([
    { number: 1, status: 'ready', apply: { status: 'done' } }
  ]);
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Blue shirt');
  await post(versions);
  await settle();
  // Published by hand meanwhile
  expect(await run(made.id)).toMatchObject({ status: 'skipped', reason: 'unchanged' });
  await setName(shirt, 'Red shirt');
  expect(await run(made.id)).toMatchObject({ status: 'published', version: 3 });

  await post(`/workspaces/shop/subscriptions/${publication.id}/disconnect`);
  expect(await run(made.id)).toMatchObject({ status: 'failed', reason: 'not_connected' });
  await json(call('DELETE', `${base}/publications/${publication.id}`));
  expect(await db.jobs.listSchedules()).toEqual([]);
});

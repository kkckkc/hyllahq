import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createBulkActionJobs } from '@hyllahq/server/domain/bulkActions/bulkJobs';
import { createConnectorJob } from '@hyllahq/server/domain/connectors/connectorJob';
import type { AnyJobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import {
  fixtureCalls,
  fixtureExtensionsPlugin
} from '@hyllahq/server/plugins/fixtureExtensionsPlugin';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { syncAllWorkspaces } from '@hyllahq/server/plugins/syncPlugins';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

installPlugins([fixtureExtensionsPlugin]);

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let ids: Record<string, string>;
let typeId: string;
let item: string;
/** Moves the clock of the job server past the wait before a retry. */
let elapsed = 0;

type Body = Record<string, unknown>;
type ConnectorRun = {
  id: string;
  status: string;
  progress: { done: number; changed: number; failed: number; unchanged: number };
  record_errors: { record_ref: string; code: string }[];
};

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Body>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const runJobs = async (definitions: AnyJobDefinition[] = [createConnectorJob(db)]) => {
  const server = createJobServer({
    db,
    definitions,
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000,
    now: () => new Date(Date.now() + elapsed)
  });
  await server.poll();
  await server.idle();
};

const start = (direction: 'push' | 'pull') =>
  json<ConnectorRun>(call('POST', `${base}/connectors/ext.memory/runs`, { direction }));
const status = (id: string) => json<ConnectorRun>(call('GET', `${base}/connector-runs/${id}`));

const set = (entity: string, attribute: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${entity}/values/${ids[attribute]}/*/*/*`, { value }));

const candidate = async (entity: string, attribute: string, source: string) =>
  (
    await db.values.getCandidate({
      workspace_id: 'default',
      entity_id: entity,
      attribute_id: ids[attribute]!,
      locale: '',
      catalog: '',
      channel: '',
      source
    })
  )?.value;

beforeEach(async () => {
  fixtureCalls.reset();
  elapsed = 0;
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await syncAllWorkspaces(db, [fixtureExtensionsPlugin]);
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
  const attributes = await json<{ id: string; code: string }[]>(call('GET', `${base}/attributes`));
  ids = Object.fromEntries(attributes.map(a => [a.code.replace('ext.', ''), a.id]));
  const types = await json<{ id: string; code: string }[]>(call('GET', `${base}/entity-types`));
  typeId = types.find(type => type.code === 'ext.item')!.id;
  item = (await json<{ id: string }>(call('POST', `${base}/entities`, { entity_type_id: typeId })))
    .id;
});

afterEach(() => db.core.close());

describe('a push', () => {
  it('sends the records with the values they show, again after a failure', async () => {
    await set(item, 'a', 1);
    await set(item, 'b', 2);
    fixtureCalls.failNext = true;
    const { id } = await start('push');

    await runJobs();
    expect(await status(id)).toMatchObject({ status: 'queued', progress: { done: 0 } });
    elapsed = 3_600_000;
    await runJobs();

    expect(await status(id)).toMatchObject({ status: 'succeeded', progress: { done: 1 } });
    expect(fixtureCalls.pushed).toHaveLength(1);
    expect(fixtureCalls.pushed[0]).toMatchObject([{ id: item }]);
    expect(fixtureCalls.pushed[0]![0]!.values).toEqual(
      expect.arrayContaining([
        { attribute: 'ext.sum', locale: '*', catalog: '*', channel: '*', value: 3 }
      ])
    );
  });
});

describe('a pull', () => {
  const values = (entries: Record<string, unknown>) =>
    Object.entries(entries).map(([attribute, value]) => ({
      attribute: `ext.${attribute}`,
      value
    }));

  it('writes the values as its source and reports what it cannot', async () => {
    fixtureCalls.pages = [
      {
        records: [
          { match: { id: item }, values: values({ a: 1, b: 2, note: 5 }) },
          { match: { identifier: { system: 'erp', id: 'none' } }, values: values({ a: 1 }) }
        ],
        cursor: 1,
        done: true
      }
    ];
    const { id } = await start('pull');
    await runJobs();

    expect(await status(id)).toMatchObject({
      status: 'succeeded',
      progress: { done: 2, changed: 0, failed: 2 },
      record_errors: [
        { record_ref: item, code: 'invalid_value' },
        { record_ref: 'erp:none', code: 'not_found' }
      ]
    });
    expect(await candidate(item, 'a', 'import:ext.memory')).toBe(1);
    // Rules run on what a connector writes
    expect(await candidate(item, 'sum', 'rule:ext.sum')).toBe(3);
  });

  it('continues from the cursor of the last page after a failure', async () => {
    fixtureCalls.pages = [
      { records: [{ match: { id: item }, values: values({ a: 1 }) }], cursor: 1, done: false },
      { records: [{ match: { id: item }, values: values({ b: 2 }) }], cursor: 2, done: true }
    ];
    fixtureCalls.failNext = true;
    const { id } = await start('pull');
    await runJobs();
    elapsed = 3_600_000;
    await runJobs();

    expect(await status(id)).toMatchObject({
      status: 'succeeded',
      progress: { done: 2, changed: 2 }
    });
    expect(fixtureCalls.cursors).toEqual([null, 1, 1]);
  });

  it('raises a conflict with a value set by hand', async () => {
    await set(item, 'a', 9);
    fixtureCalls.pages = [
      { records: [{ match: { id: item }, values: values({ a: 1 }) }], cursor: 1, done: true }
    ];
    await start('pull');
    await runJobs();
    expect(await db.conflicts.listOpenForEntities('default', [item])).toMatchObject([
      { source: 'import:ext.memory', upstream_value: 1, manual_value: 9 }
    ]);
  });
});

describe('undoing a bulk action', () => {
  it('leaves what rules derived to be derived again', async () => {
    await set(item, 'a', 1);
    await set(item, 'b', 2);
    const started = await json<{ id: string }>(
      call('POST', `${base}/bulk-actions`, {
        selection: { entity_type_id: typeId, ids: [item] },
        action: {
          type: 'set',
          attribute_id: ids['a'],
          locale: '*',
          catalog: '*',
          channel: '*',
          value: 5
        }
      })
    );
    await runJobs(createBulkActionJobs(db));
    expect(await candidate(item, 'sum', 'rule:ext.sum')).toBe(7);

    const undo = await json<{ id: string }>(
      call('POST', `${base}/bulk-actions/${started.id}/undo`)
    );
    await runJobs(createBulkActionJobs(db));

    expect(await candidate(item, 'a', 'ui')).toBe(1);
    expect(await candidate(item, 'sum', 'rule:ext.sum')).toBe(3);
    expect(await json(call('GET', `${base}/transfers/runs/${undo.id}`))).toMatchObject({
      status: 'succeeded',
      progress: { changed: 1, failed: 0 }
    });
    expect(await json(call('GET', `${base}/transfers/runs/${undo.id}/errors`))).toMatchObject({
      items: []
    });
  });
});

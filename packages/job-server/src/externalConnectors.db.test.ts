import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadExternalConnectorConfig, loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createConnectorJob } from '@hyllahq/server/domain/connectors/connectorJob';
import { fixtureExtensionsPlugin } from '@hyllahq/server/plugins/fixtureExtensionsPlugin';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { syncAllWorkspaces } from '@hyllahq/server/plugins/syncPlugins';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const encryptionKey = 'k'.repeat(40);
const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: encryptionKey });
const password = 'correct horse';
const base = '/workspaces/default';

installPlugins([fixtureExtensionsPlugin]);

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let item: string;
let elapsed = 0;

/** The other system: answers `/pages?cursor=`, as `pages` says, and records what it was asked. */
let stub: http.Server;
let baseUrl: string;
let requests: { cursor: string | null; authorization: string | undefined }[];
let pages: Record<string, unknown>;
let dropOnce: string | null;

type Body = Record<string, unknown>;
type Run = { id: string; status: string; error: string | null; progress: { done: number } };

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

const runJobs = async (limits: Partial<ReturnType<typeof loadExternalConnectorConfig>> = {}) => {
  const server = createJobServer({
    db,
    definitions: [
      createConnectorJob(db, {
        config: { ...loadExternalConnectorConfig({}), ...limits },
        encryption: config.ai.encryption
      })
    ],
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

const manifest = (version: string, extra: Body = {}) => ({
  manifest_version: 1,
  code: 'json',
  label: 'JSON',
  version,
  allowed_hosts: ['127.0.0.1'],
  config_fields: [{ key: 'baseUrl', label: 'Base URL', required: true }],
  ...extra
});

const jsonBundle = `
globalThis.pull = async ({ cursor, config }) => {
  const url = config.baseUrl + '/pages' + (cursor === null ? '' : '?cursor=' + cursor);
  const response = await host.fetch({ url });
  if (response.status !== 200) throw new Error('The other system answered ' + response.status);
  return JSON.parse(response.body);
};`;

const upload = (workspace: string, source: string, version = '1', extra: Body = {}) =>
  json<{ id: string }>(
    call('POST', `/workspaces/${workspace}/external-connectors/bundles`, {
      manifest: manifest(version, extra),
      source
    })
  );

const install = (bundleId: string, extra: Body = {}, workspace = 'default') =>
  json(
    call('PUT', `/workspaces/${workspace}/external-connectors/json`, {
      bundle_id: bundleId,
      approved_hosts: ['127.0.0.1'],
      config: { baseUrl },
      ...extra
    })
  );

const start = () =>
  json<Run>(call('POST', `${base}/connectors/sandbox.json/runs`, { direction: 'pull' }));
const status = (id: string) => json<Run>(call('GET', `${base}/connector-runs/${id}`));

const values = (entries: Record<string, unknown>) =>
  Object.entries(entries).map(([attribute, value]) => ({ attribute: `ext.${attribute}`, value }));

const stored = async (attribute: string) => {
  const attributes = await json<{ id: string; code: string }[]>(call('GET', `${base}/attributes`));
  const id = attributes.find(a => a.code === `ext.${attribute}`)!.id;
  return (
    await db.values.getCandidate({
      workspace_id: 'default',
      entity_id: item,
      attribute_id: id,
      locale: '',
      catalog: '',
      channel: '',
      source: 'import:sandbox.json'
    })
  )?.value;
};

beforeEach(async () => {
  elapsed = 0;
  requests = [];
  dropOnce = null;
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
  const types = await json<{ id: string; code: string }[]>(call('GET', `${base}/entity-types`));
  const typeId = types.find(type => type.code === 'ext.item')!.id;
  item = (await json<{ id: string }>(call('POST', `${base}/entities`, { entity_type_id: typeId })))
    .id;

  pages = {
    '': { records: [{ match: { id: item }, values: values({ a: 1 }) }], cursor: '1', done: false },
    '1': { records: [{ match: { id: item }, values: values({ b: 2 }) }], cursor: '2', done: true }
  };
  stub = http.createServer((request, response) => {
    const cursor = new URL(request.url!, 'http://stub').searchParams.get('cursor');
    requests.push({ cursor, authorization: request.headers.authorization });
    if (dropOnce === (cursor ?? '')) {
      dropOnce = null;
      request.socket.destroy();
      return;
    }
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(pages[cursor ?? ''] ?? {}));
  });
  await new Promise<void>(resolve => stub.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise(resolve => stub.close(resolve));
  await db.core.close();
});

describe('an external pull connector', () => {
  it('imports the pages it pulls, with the credential added by the host', async () => {
    const bundle = await upload('default', jsonBundle);
    const installed = await install(bundle.id, { credential: 'token-1' });
    expect(installed).toMatchObject({ connector: 'sandbox.json', has_credential: true });
    expect(JSON.stringify(installed)).not.toContain('token-1');

    const { id } = await start();
    await runJobs();

    expect(await status(id)).toMatchObject({ status: 'succeeded', progress: { done: 2 } });
    expect(await stored('a')).toBe(1);
    expect(await stored('b')).toBe(2);
    expect(requests.map(r => r.authorization)).toEqual(['Bearer token-1', 'Bearer token-1']);
  });

  it('retries with the bundle it started with, from the last committed cursor', async () => {
    const v1 = await upload('default', jsonBundle, '1');
    await install(v1.id);
    // The connection breaks on the second page
    dropOnce = '1';
    const { id } = await start();
    await runJobs();
    expect(await status(id)).toMatchObject({ status: 'queued', progress: { done: 1 } });

    // A newer version is pinned meanwhile; it would fail if the retry ran it
    const v2 = await upload(
      'default',
      `globalThis.pull = async () => { throw new Error('v2'); };`,
      '2'
    );
    await install(v2.id);
    elapsed = 3_600_000;
    await runJobs();

    expect(await status(id)).toMatchObject({ status: 'succeeded', progress: { done: 2 } });
    expect(requests.map(r => r.cursor)).toEqual([null, '1', '1']);
  });

  it('fails a run that is over its CPU budget', async () => {
    const bundle = await upload('default', `globalThis.pull = async () => { for (;;) {} };`);
    await install(bundle.id);
    const { id } = await start();
    await runJobs({ cpuMs: 300 });
    expect(await status(id)).toMatchObject({ status: 'failed' });
    expect((await status(id)).error).toContain('CPU');
  });

  it('fails a run that returns an invalid page, writing nothing', async () => {
    pages[''] = { records: 'none', cursor: null, done: true };
    const bundle = await upload('default', jsonBundle);
    await install(bundle.id);
    const { id } = await start();
    await runJobs();
    expect(await status(id)).toMatchObject({ status: 'failed', progress: { done: 0 } });
    expect((await status(id)).error).toContain('invalid page');
  });

  it('fails a run that requests a host that is not approved', async () => {
    const bundle = await upload('default', jsonBundle, '1', {
      allowed_hosts: ['127.0.0.1', 'localhost']
    });
    await install(bundle.id, { config: { baseUrl: baseUrl.replace('127.0.0.1', 'localhost') } });
    const { id } = await start();
    await runJobs();
    expect(await status(id)).toMatchObject({ status: 'failed' });
    expect((await status(id)).error).toContain('not approved');
    expect(requests).toEqual([]);
  });

  it('does not run a disabled connector, and needs the credential again when hosts change', async () => {
    const bundle = await upload('default', jsonBundle, '1', {
      allowed_hosts: ['127.0.0.1', 'api.example.com']
    });
    await install(bundle.id, { credential: 'token-1' });
    const moved = await call('PUT', `${base}/external-connectors/json`, {
      bundle_id: bundle.id,
      approved_hosts: ['api.example.com'],
      config: { baseUrl }
    });
    expect(moved.status).toBe(400);

    await json(call('PATCH', `${base}/external-connectors/json`, { enabled: false }));
    expect((await start().catch(error => String(error))).toString()).toContain('disabled');
  });

  it('keeps one workspace out of the installations of another', async () => {
    await json(call('POST', '/workspaces', { id: 'shop', name: 'Shop' }));
    const bundle = await upload('default', jsonBundle);
    await install(bundle.id);

    expect(await json(call('GET', '/workspaces/shop/external-connectors/bundles'))).toEqual([]);
    expect(await json(call('GET', '/workspaces/shop/external-connectors'))).toEqual([]);
    const other = await call('PUT', '/workspaces/shop/external-connectors/json', {
      bundle_id: bundle.id,
      approved_hosts: ['127.0.0.1'],
      config: { baseUrl }
    });
    expect(other.status).toBe(404);
    const run = await call('POST', '/workspaces/shop/connectors/sandbox.json/runs', {
      direction: 'pull'
    });
    expect(run.status).toBe(404);
  });
});

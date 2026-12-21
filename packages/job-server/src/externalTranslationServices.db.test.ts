import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadExternalConnectorConfig, loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { askModel } from '@hyllahq/server/domain/ai/aiModel';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createTranslationSendJob } from '@hyllahq/server/domain/translations/translationJobs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(40) });
const external = { ...loadExternalConnectorConfig({}), warmExecutors: 0 };
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

type Body = Record<string, unknown>;
type Job = {
  id: string;
  status: string;
  message: string | null;
  items: Record<'total' | 'sent' | 'applied' | 'submitted' | 'failed', number>;
};

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let nameId: string;
let jacket: string;
let tent: string;
let stub: http.Server;
let baseUrl: string;
/** What the translation service was asked, and how it answers. */
let asked: { keys: string[]; authorization: string | undefined }[];
let answer: (segments: { key: string; source: string }[]) => unknown;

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

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createTranslationSendJob(
        db,
        { config: config.ai, model: askModel },
        { config: external, encryption: config.ai.encryption }
      )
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
    now: () => new Date()
  });
  await server.poll();
  await server.idle();
};

const bundleSource = `
globalThis.translate = async ({ target_locale, segments, config }) => {
  const response = await host.fetch({
    url: config.baseUrl + '/translate',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      target: target_locale,
      segments: segments.map(segment => ({ key: segment.key, source: segment.source }))
    })
  });
  if (response.status !== 200) throw new Error('The service answered ' + response.status);
  return JSON.parse(response.body);
};`;

const manifest = (extra: Body = {}) => ({
  manifest_version: 1,
  code: 'tr',
  label: 'Sandboxed translations',
  version: '1',
  directions: ['translate'],
  allowed_hosts: ['127.0.0.1'],
  config_fields: [{ key: 'baseUrl', label: 'Base URL', required: true }],
  ...extra
});

const install = async (extra: Body = {}) => {
  const bundle = await json<{ id: string }>(
    call('POST', `${base}/external-connectors/bundles`, {
      manifest: manifest(),
      source: bundleSource
    })
  );
  return json(
    call('PUT', `${base}/external-connectors/tr`, {
      bundle_id: bundle.id,
      approved_hosts: ['127.0.0.1'],
      config: { baseUrl },
      credential: 'secret-token',
      ...extra
    })
  );
};

const sendAll = async () => {
  const sent = await json<Job>(
    call('POST', `${base}/translations/sv-SE/jobs`, { service: 'sandbox.tr' })
  );
  await runJobs();
  return json<Job>(call('GET', `${base}/translations/jobs/${sent.id}`));
};

const entity = async (typeId: string, familyId: string) => {
  const id = randomUUID();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'active',
    created_at: now,
    updated_at: now
  });
  return id;
};

const put = (id: string, locale: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${nameId}/${locale}/*/*`, { value }));

const swedish = async (id: string) => {
  const response = await call('GET', `${base}/entities/${id}/values/${nameId}/sv-SE/*/*`);
  if (response.status !== 200) return null;
  const body = (await response.json()) as {
    value: unknown;
    fallback: unknown;
    provenance: { source: string };
  };
  // A value shown from the fallback locale is not translated
  return body.fallback === null ? body : null;
};

beforeEach(async () => {
  asked = [];
  answer = segments => ({
    translations: segments.map(({ key, source }) => ({ key, value: `sv ${source}` }))
  });
  stub = http.createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += String(chunk);
    const { segments } = JSON.parse(text) as { segments: { key: string; source: string }[] };
    asked.push({ keys: segments.map(s => s.key), authorization: request.headers.authorization });
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answer(segments)));
  });
  await new Promise<void>(resolve => stub.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;

  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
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
  for (const [code, label, fallback_code] of [
    ['en', 'English', null],
    ['sv-SE', 'Svenska', 'en']
  ] as const) {
    await json(call('POST', `${base}/locales`, { code, label, fallback_code }));
  }
  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  nameId = (
    await json<{ id: string }>(
      call('POST', `${base}/attributes`, {
        group_ids: [group],
        code: 'name',
        label: 'Name',
        type: 'text',
        config: { max_length: 20 },
        localizable: true
      })
    )
  ).id;
  jacket = await entity(typeId, familyId);
  tent = await entity(typeId, familyId);
  await put(jacket, 'en', 'Shell jacket');
  await put(tent, 'en', 'Tent');
});

afterEach(async () => {
  await new Promise(resolve => stub.close(resolve));
  await db.core.close();
});

describe('a sandboxed translation service', () => {
  it('is listed only while it is installed and enabled', async () => {
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([]);
    await install();
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([
      { code: 'sandbox.tr', label: 'Sandboxed translations' }
    ]);
    await json(call('PATCH', `${base}/external-connectors/tr`, { enabled: false }));
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([]);
  });

  it('translates the values of a job with the credential of the installation', async () => {
    await install();
    const job = await sendAll();
    expect(job).toMatchObject({ status: 'completed', items: { total: 2, applied: 2 } });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.authorization).toBe('Bearer secret-token');
    expect(await swedish(jacket)).toMatchObject({
      value: 'sv Shell jacket',
      provenance: { source: 'translation:sandbox.tr' }
    });
  });

  it('fails the values the service leaves out or returns too long', async () => {
    await install();
    answer = segments => ({
      translations: segments.flatMap(({ key, source }) =>
        source === 'Tent' ? [] : [{ key, value: 'x'.repeat(30) }]
      )
    });
    const job = await sendAll();
    expect(job).toMatchObject({ status: 'failed', items: { total: 2, failed: 2 } });
  });

  it('fails the job when the service answers for a segment that was not sent', async () => {
    await install();
    answer = () => ({ translations: [{ key: 'other', value: 'x' }] });
    const job = await sendAll();
    expect(job.status).toBe('failed');
    expect(job.message).toContain('invalid result');
  });

  it('fails the job when no host is approved', async () => {
    await install({ approved_hosts: [] });
    const job = await sendAll();
    expect(job.status).toBe('failed');
    expect(job.message).toMatch(/not approved/);
    expect(asked).toHaveLength(0);
  });

  it('suggests a translation of one value without saving it', async () => {
    await install();
    const suggestion = await json<{ value: string; service_label: string }>(
      call('POST', `${base}/translations/sv-SE/suggest`, {
        service: 'sandbox.tr',
        entity_id: tent,
        attribute_id: nameId,
        channel: '*'
      })
    );
    expect(suggestion).toMatchObject({ value: 'sv Tent', service_label: 'Sandboxed translations' });
    expect(await swedish(tent)).toBeNull();
  });

  it('refuses to suggest with a service that is not sandboxed or installed', async () => {
    const suggest = (service: string) =>
      call('POST', `${base}/translations/sv-SE/suggest`, {
        service,
        entity_id: tent,
        attribute_id: nameId,
        channel: '*'
      });
    expect((await suggest('ai')).status).toBe(400);
    expect((await suggest('sandbox.tr')).status).toBe(404);
  });
});

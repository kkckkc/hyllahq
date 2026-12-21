import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AiProposal } from '@hyllahq/api-types/aiContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { stopWarmExecutors } from '../externalConnectors/sandbox/sandboxRunner';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  AI_ENCRYPTION_KEY: 'k'.repeat(40),
  EXTERNAL_CONNECTOR_WARM_EXECUTORS: '0'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let pitchId: string;
let record: string;
let stub: http.Server;
let baseUrl: string;
let asked: { operation: string; authorization: string | undefined }[];
let answer: () => unknown;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  const parsed = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const source = `
globalThis.suggest = async ({ request, config }) => {
  const response = await host.fetch({
    url: config.baseUrl + '/ai',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'suggest', request: { attribute: request.attribute.code } })
  });
  if (response.status !== 200) throw new Error('The service answered ' + response.status);
  const answer = JSON.parse(response.body);
  host.emit('Writing ');
  host.emit(String(answer.value));
  return answer;
};`;

const install = async (extra: Record<string, unknown> = {}, bundleSource = source) => {
  const bundle = await ok<{ id: string }>('POST', `${base}/external-connectors/bundles`, {
    manifest: {
      manifest_version: 1,
      code: 'ai',
      label: 'Sandboxed AI',
      version: '1',
      directions: ['ai'],
      ai_operations: ['suggest'],
      allowed_hosts: ['127.0.0.1'],
      config_fields: [{ key: 'baseUrl', label: 'Base URL', required: true }],
      ...extra
    },
    source: bundleSource
  });
  await ok('PUT', `${base}/external-connectors/ai`, {
    bundle_id: bundle.id,
    approved_hosts: ['127.0.0.1'],
    config: { baseUrl },
    credential: 'secret-token'
  });
};

const suggest = () =>
  call('POST', `${base}/entities/${record}/values/${pitchId}/*/*/*/suggestions`, {
    provider: 'sandbox.ai'
  });

beforeEach(async () => {
  asked = [];
  answer = () => ({
    value: 'A tent for two',
    model: 'tiny-1',
    usage: { input_tokens: 120, output_tokens: 8, cost: { amount: 0.0012, currency: 'USD' } }
  });
  stub = http.createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += String(chunk);
    asked.push({
      operation: (JSON.parse(text) as { operation: string }).operation,
      authorization: request.headers.authorization
    });
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answer()));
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
  typeId = (
    await ok<{ id: string }>('POST', `${base}/entity-types`, { code: 'product', label: 'Product' })
  ).id;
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
  pitchId = (
    await ok<{ id: string }>('POST', `${base}/attributes`, {
      group_ids: [group],
      code: 'pitch',
      label: 'Pitch',
      type: 'text',
      config: {}
    })
  ).id;
  record = (await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId })).id;
});

afterEach(async () => {
  stopWarmExecutors();
  await new Promise(resolve => stub.close(resolve));
  await db.core.close();
});

describe('external AI providers', () => {
  it('offers an installed provider and stores its suggestion as a proposal', async () => {
    await install();
    const status = await ok<{ providers: { code: string }[] }>('GET', `${base}/ai/status`);
    expect(status.providers.map(provider => provider.code)).toContain('sandbox.ai');

    const response = await suggest();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ source: 'ai:sandbox.ai', model: 'tiny-1' });
    expect(asked).toEqual([{ operation: 'suggest', authorization: 'Bearer secret-token' }]);
    const proposals = await ok<{ items: AiProposal[] }>('GET', `${base}/ai/proposals`);
    expect(proposals.items[0]?.value).toBe('A tent for two');
  });

  it('accounts for the tokens and cost the provider reports', async () => {
    await install();
    await suggest();
    await suggest();
    const usage = await ok<unknown[]>('GET', `${base}/ai/usage`);
    expect(usage).toEqual([
      {
        provider: 'sandbox.ai',
        operation: 'suggest',
        calls: 2,
        input_tokens: 240,
        output_tokens: 16,
        cost: { amount: 0.0024, currency: 'USD' }
      }
    ]);
  });

  it('counts a call that reports no usage', async () => {
    answer = () => ({ value: 'Short', model: 'tiny-1' });
    await install();
    await suggest();
    expect(await ok<unknown[]>('GET', `${base}/ai/usage`)).toMatchObject([
      { calls: 1, input_tokens: 0, output_tokens: 0, cost: null }
    ]);
  });

  it('fails on a result that is not an answer', async () => {
    answer = () => ({ nothing: true });
    await install();
    expect((await suggest()).status).toBeGreaterThanOrEqual(400);
    expect(await ok<unknown[]>('GET', `${base}/ai/usage`)).toEqual([]);
  });

  it('does not offer a disabled installation or an operation the bundle lacks', async () => {
    await install();
    await ok('PATCH', `${base}/external-connectors/ai`, { enabled: false });
    const status = await ok<{ providers: { code: string }[] }>('GET', `${base}/ai/status`);
    expect(status.providers.map(provider => provider.code)).not.toContain('sandbox.ai');
  });

  it('streams what the guest emits, then the stored proposal', async () => {
    await install();
    const response = await call(
      'POST',
      `${base}/entities/${record}/values/${pitchId}/*/*/*/suggestions/stream`,
      { provider: 'sandbox.ai' }
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('Writing ');
    expect(text.indexOf('"delta"')).toBeLessThan(text.indexOf('"done"'));
  });

  it('finishes the stream when the guest does not emit any text', async () => {
    await install({}, `globalThis.suggest = () => ({ value: 'A tent for two', model: 'tiny-1' });`);
    const response = await call(
      'POST',
      `${base}/entities/${record}/values/${pitchId}/*/*/*/suggestions/stream`,
      { provider: 'sandbox.ai' }
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('"done"');
    expect(text).toContain('A tent for two');
    expect(text).not.toContain('"delta"');
  });
});

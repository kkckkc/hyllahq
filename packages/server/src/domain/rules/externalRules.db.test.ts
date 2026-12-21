import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { stopWarmExecutors } from '../externalConnectors/sandbox/sandboxRunner';
import {
  BREAKER_FAILURES,
  configureExternalRules,
  resetExternalRuleBreakers
} from './externalRules';
import { loadExternalRules } from '../externalConnectors/externalConnector';
import { applyRule } from '../values/valueService';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  EXTERNAL_CONNECTOR_WARM_EXECUTORS: '0',
  EXTERNAL_RULE_CPU_MS: '100',
  EXTERNAL_RULE_WALL_CLOCK_MS: '5000'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let ids: Record<string, string>;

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

const path = (entity: string, attribute: string) =>
  `${base}/entities/${entity}/values/${ids[attribute]}/*/*/*`;

const set = (entity: string, attribute: string, value: unknown) =>
  call('PUT', path(entity, attribute), { value });

const shown = async (entity: string, attribute: string) => {
  const response = await call('GET', path(entity, attribute));
  return response.ok ? ((await response.json()) as { value: unknown }).value : undefined;
};

const source = (body: string) =>
  `globalThis.derive = async ({ rule, values, config }) => { ${body} };`;

const total = `
  if (typeof values.net !== 'number' || typeof values.packaging !== 'number') return {};
  return { value: values.net + values.packaging };`;

const install = async (body = total, extra: Record<string, unknown> = {}, code = 'weights') => {
  const bundle = await ok<{ id: string }>('POST', `${base}/external-connectors/bundles`, {
    manifest: {
      manifest_version: 1,
      code,
      label: 'Weights',
      version: '1',
      directions: ['rule'],
      rules: [
        {
          code: 'total',
          label: 'Total',
          inputs: ['net', 'packaging'],
          target: 'total'
        }
      ],
      allowed_hosts: [],
      ...extra
    },
    source: source(body)
  });
  await ok('PUT', `${base}/external-connectors/${code}`, {
    bundle_id: bundle.id,
    approved_hosts: []
  });
  return bundle.id;
};

const problemsOf = (entityId: string) =>
  db.core.transaction(async tx => {
    const outcome = await applyRule(
      tx,
      { workspaceId: 'default' },
      entityId,
      'sandbox.weights.total'
    );
    return outcome.problems;
  });

const create = async () =>
  (
    await ok<{ id: string }>('POST', `${base}/entities`, {
      entity_type_id: typeId
    })
  ).id;

beforeEach(async () => {
  resetExternalRuleBreakers();
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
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
    await ok<{ id: string }>('POST', `${base}/entity-types`, {
      code: 'product',
      label: 'Product'
    })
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
  ids = {};
  for (const code of ['net', 'packaging', 'total']) {
    ids[code] = (
      await ok<{ id: string }>('POST', `${base}/attributes`, {
        group_ids: [group],
        code,
        label: code,
        type: 'number',
        config: {}
      })
    ).id;
  }
});

afterEach(async () => {
  stopWarmExecutors();
  configureExternalRules(null);
  await db.core.close();
});

describe('external rules', () => {
  it('derives a value in the write that changed an input, and lists the rule', async () => {
    await install();
    expect(await ok('GET', `${base}/extensions`)).toMatchObject([
      {
        code: 'sandbox',
        rules: [{ code: 'sandbox.weights.total', target: 'total' }]
      }
    ]);
    const id = await create();
    await set(id, 'net', 2);
    expect(await shown(id, 'total')).toBeUndefined();
    await set(id, 'packaging', 1);
    expect(await shown(id, 'total')).toBe(3);
    await set(id, 'net', 3);
    expect(await shown(id, 'total')).toBe(4);
    const candidate = await db.values.getCandidate({
      workspace_id: 'default',
      entity_id: id,
      attribute_id: ids['total']!,
      locale: '',
      catalog: '',
      channel: '',
      source: 'rule:sandbox.weights.total'
    });
    expect(candidate).not.toBeNull();
  });

  it('removes the value when the rule gives none', async () => {
    await install();
    const id = await create();
    await set(id, 'net', 1);
    await set(id, 'packaging', 1);
    expect(await shown(id, 'total')).toBe(2);
    await call('DELETE', path(id, 'net'));
    expect(await shown(id, 'total')).toBeUndefined();
  });

  it('keeps the value and the write when the rule crashes, loops or answers wrongly', async () => {
    for (const body of ['throw new Error("boom");', 'for (;;) {}', 'return { nope: 1 };']) {
      resetExternalRuleBreakers();
      await ok('DELETE', `${base}/external-connectors/weights`);
      await install(total);
      const id = await create();
      await set(id, 'net', 1);
      await set(id, 'packaging', 1);
      expect(await shown(id, 'total')).toBe(2);
      await install(body, { version: '2' });
      const response = await set(id, 'net', 5);
      expect(response.ok).toBe(true);
      expect(await shown(id, 'net')).toBe(5);
      expect(await shown(id, 'total')).toBe(2);
    }
  });

  it('reports the failure of a rule where rules are run for a record', async () => {
    await install('throw new Error("boom");');
    const id = await create();
    await set(id, 'net', 1);
    await set(id, 'packaging', 1);
    const problems = await problemsOf(id);
    expect(problems).toMatchObject([{ rule: 'sandbox.weights.total', code: 'external_failed' }]);
  });

  it('pauses an installation after repeated failures', async () => {
    await install('throw new Error("boom");');
    const id = await create();
    let calls = 0;
    for (let i = 0; i < BREAKER_FAILURES + 2; i++) {
      calls++;
      await set(id, 'net', i + 1);
    }
    const problems = await problemsOf(id);
    expect(calls).toBeGreaterThan(BREAKER_FAILURES);
    expect(problems).toMatchObject([{ code: 'external_disabled' }]);
  });

  it('does not run a disabled installation', async () => {
    await install();
    await ok('PATCH', `${base}/external-connectors/weights`, {
      enabled: false
    });
    const id = await create();
    await set(id, 'net', 1);
    await set(id, 'packaging', 1);
    expect(await shown(id, 'total')).toBeUndefined();
  });

  it('refuses a value the attribute does not accept without failing the write', async () => {
    await install('return { value: "not a number" };');
    const id = await create();
    await set(id, 'net', 1);
    const response = await set(id, 'packaging', 1);
    expect(response.ok).toBe(true);
    expect(await shown(id, 'total')).toBeUndefined();
  });

  it('is not run for another workspace', async () => {
    await install();
    expect(await loadExternalRules(db, { config: config.externalConnectors }, 'other')).toEqual([]);
  });
});

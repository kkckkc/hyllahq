import { randomUUID } from 'node:crypto';
import type { AiClassification } from '../../api-types/src/aiContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import type { ModelRequest } from '@hyllahq/server/domain/ai/aiModel';
import { createClassifyJob } from '@hyllahq/server/domain/aiSuggestions/classifyJob';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  OPENAI_API_KEY: 'installation-key',
  OPENAI_BASE_URL: 'https://models.example.com/v1'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let nameId: string;
let records: Record<string, string>;
let asked: string[];

type Run = {
  id: string;
  kind: string;
  status: string;
  name: string;
  progress: { total: number; done: number; changed: number; failed: number; unchanged: number };
  can_undo: boolean;
};

const call = (method: string, path: string, body?: unknown, as = cookie) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: as },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return response.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
};

/** Answers with the shoes category, and fails for the record named "Broken". */
const model = async ({ prompt }: ModelRequest) => {
  const name = /"name":"([^"]*)"/.exec(prompt)?.[1] ?? '';
  asked.push(name);
  if (name === 'Broken') throw new Error('The model is down');
  const key = prompt
    .split('\n')
    .find(line => line.endsWith('\tShoes'))
    ?.split('\t')[0];
  return JSON.stringify({ categories: [{ id: key, confidence: 0.85 }], family: null });
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createClassifyJob(db, { config: config.ai, model })],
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

const classifyAll = async (ids: string[], body: object = {}) => {
  const started = await json<Run>(
    call('POST', `${base}/ai/classify`, {
      selection: { entity_type_id: typeId, ids },
      kinds: ['category'],
      ...body
    })
  );
  await runJobs();
  return json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
};

const proposals = async () =>
  (await json<{ items: AiClassification[] }>(call('GET', `${base}/ai/classifications?limit=100`)))
    .items;

beforeEach(async () => {
  asked = [];
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt),
    aiModel: model
  });
  cookie = await login('admin');
  typeId = (
    await json<{ id: string }>(
      call('POST', `${base}/entity-types`, {
        code: 'product',
        label: 'Product'
      })
    )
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
  nameId = (
    await json<{ id: string }>(
      call('POST', `${base}/attributes`, {
        code: 'name',
        label: 'Name',
        type: 'text',
        group_ids: [group],
        config: {}
      })
    )
  ).id;
  await json(
    call('POST', `${base}/category-trees`, { code: 'master', label: 'Master', kind: 'master' })
  );
  await json(
    call('POST', `${base}/category-trees/master/categories`, {
      code: 'shoes',
      label: 'Shoes',
      parent_id: null
    })
  );
  records = {};
  for (const name of ['Boot', 'Sneaker', 'Broken']) {
    const { id } = await json<{ id: string }>(
      call('POST', `${base}/entities`, { entity_type_id: typeId })
    );
    await json(call('PUT', `${base}/entities/${id}/values/${nameId}/*/*`, { value: name }));
    records[name] = id;
  }
});

afterEach(() => db.core.close());

describe('classifying many records', () => {
  it('proposes for each record and reports those it could not classify', async () => {
    const run = await classifyAll(Object.values(records));
    expect(run).toMatchObject({
      kind: 'bulk',
      status: 'succeeded',
      name: 'Suggest classification for 3 records',
      can_undo: false,
      progress: { total: 3, done: 3, changed: 2, failed: 1, unchanged: 0 }
    });
    expect(asked.sort()).toEqual(['Boot', 'Broken', 'Sneaker']);
    const open = await proposals();
    expect(open.map(item => item.entity.id).sort()).toEqual(
      [records['Boot'], records['Sneaker']].sort()
    );
    expect(open[0]).toMatchObject({ target: { code: 'shoes' }, confidence_level: 'high' });
    const errors = await json<{ items: { entity_id: string; code: string }[] }>(
      call('GET', `${base}/transfers/runs/${run.id}/errors`)
    );
    expect(errors.items).toMatchObject([{ entity_id: records['Broken'], code: 'ai_failed' }]);
    // Nothing on the records changes
    expect(
      await json<unknown[]>(call('GET', `${base}/entities/${records['Boot']}/categories`))
    ).toEqual([]);
  });

  it('counts a record it has nothing new for as unchanged', async () => {
    await classifyAll([records['Boot']!]);
    const [first] = await proposals();
    await json(
      call('POST', `${base}/ai/classifications/review`, { ids: [first!.id], decision: 'accept' })
    );
    const again = await classifyAll([records['Boot']!]);
    expect(again.progress).toMatchObject({ changed: 0, unchanged: 1, failed: 0 });
  });

  it('refuses a tree that does not exist before starting', async () => {
    const response = await call('POST', `${base}/ai/classify`, {
      selection: { entity_type_id: typeId, ids: [records['Boot']] },
      tree: 'nope'
    });
    expect(response.status).toBe(400);
  });
});

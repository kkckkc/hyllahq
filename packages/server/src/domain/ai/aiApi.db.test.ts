import { randomUUID } from 'node:crypto';
import type { AiConfig, AiProposal } from '@hyllahq/api-types/aiContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import type { ModelRequest } from './aiModel';

const environment = {
  JWT_SECRET: 'x'.repeat(32),
  AI_ENCRYPTION_KEY: 'k'.repeat(32),
  OPENAI_API_KEY: 'installation-key',
  OPENAI_BASE_URL: 'https://models.example.com/v1'
};
const config = loadServerConfig(environment);
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let attributes: Record<string, string>;
let record: string;
let asked: ModelRequest[];
let answer: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T>(method: string, path: string, body?: unknown, cookie = admin) => {
  const response = await call(method, path, body, cookie);
  const parsed = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(parsed)}`);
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
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const userWith = async (username: string, role: string, locales: string[] = []) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberGrants(
    'default',
    user.id,
    [{ role_id: role, catalogs: [], locales, attribute_groups: [] }],
    now
  );
  return login(username);
};

const createRecord = async () =>
  (await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId })).id;

const path = (attribute: string, locale = '*', entity = record) =>
  `${base}/entities/${entity}/values/${attributes[attribute]}/${locale}/*/*`;

const set = (attribute: string, value: unknown, locale = '*', entity = record) =>
  ok('PUT', path(attribute, locale, entity), { value });

const suggest = (attribute: string, locale = '*', entity = record, cookie = admin) =>
  call('POST', `${path(attribute, locale, entity)}/suggestions`, { provider: 'llm' }, cookie);

const suggested = async (attribute: string, locale = '*', entity = record) => {
  const response = await suggest(attribute, locale, entity);
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as { id: string };
};

const proposals = async (query = '', cookie = admin) =>
  (
    await ok<{ items: AiProposal[]; next_cursor: string | null }>(
      'GET',
      `${base}/ai/proposals${query}`,
      undefined,
      cookie
    )
  ).items;

const review = async (
  ids: string[],
  decision: 'accept' | 'reject',
  extra: object = {},
  cookie = admin
) =>
  (
    await ok<{ results: { status: string; stale: boolean; error: string | null }[] }>(
      'POST',
      `${base}/ai/proposals/review`,
      { ids, decision, ...extra },
      cookie
    )
  ).results;

const shown = async (attribute: string, locale = '*', entity = record) => {
  const response = await call('GET', path(attribute, locale, entity));
  return response.ok ? ((await response.json()) as { value: unknown }).value : undefined;
};

const settings = {
  enabled: true,
  provider: 'openai',
  base_url: null,
  model: null,
  temperature: null,
  system_prompt: null
};

beforeEach(async () => {
  asked = [];
  answer = '{"value": "Suggested"}';
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt),
    aiModel: async request => {
      asked.push(request);
      return answer;
    }
  });
  admin = await login('admin');
  for (const code of ['en', 'sv-SE']) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: null,
      enabled: true,
      created_at: now
    });
  }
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
  attributes = {};
  for (const body of [
    { code: 'name', label: 'Name', type: 'text', localizable: true },
    { code: 'pitch', label: 'Pitch', type: 'text' },
    { code: 'weight', label: 'Weight', type: 'number' }
  ]) {
    attributes[body.code] = (
      await ok<{ id: string }>('POST', `${base}/attributes`, {
        group_ids: [group],
        config: {},
        ...body
      })
    ).id;
  }
  record = await createRecord();
  await set('name', 'Jacket', 'en');
});

afterEach(() => db.core.close());

describe('AI settings', () => {
  const put = (body: object, cookie = admin) => call('PUT', `${base}/ai/config`, body, cookie);

  it('stores a key that is never sent back', async () => {
    const response = await put({ ...settings, api_key: 'workspace-key' });
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ has_api_key: true, available: true });
    expect(text).not.toContain('workspace-key');
    expect((await db.ai.getConfig('default'))!.api_key_enc).not.toContain('workspace-key');

    await suggested('pitch');
    expect(asked[0]!.settings).toMatchObject({ apiKey: 'workspace-key', baseUrl: null });
  });

  it('uses the installation key only with the installation base URL', async () => {
    await suggested('pitch');
    expect(asked[0]!.settings).toMatchObject({
      apiKey: 'installation-key',
      baseUrl: 'https://models.example.com/v1'
    });
    const elsewhere = 'https://elsewhere.example.com/v1';
    expect((await put({ ...settings, base_url: elsewhere })).status).toBe(400);
  });

  it('asks for the key again when what it is sent to changes', async () => {
    await put({ ...settings, api_key: 'workspace-key' });
    const moved = { ...settings, base_url: 'https://elsewhere.example.com/v1' };
    expect((await put(moved)).status).toBe(400);
    expect((await put({ ...moved, api_key: 'other-key' })).status).toBe(200);
    expect((await put({ ...moved, model: 'small' })).status).toBe(200);
    expect((await db.ai.getConfig('default'))!.api_key_enc).not.toBeNull();
  });

  it('can switch the built-in provider off', async () => {
    await put({ ...settings, enabled: false });
    expect(await ok('GET', `${base}/ai/status`)).toEqual({ providers: [] });
    expect((await suggest('pitch')).status).toBe(404);
  });

  it('is for those who manage the workspace', async () => {
    const editor = await userWith('editor', 'editor');
    expect((await call('GET', `${base}/ai/config`, undefined, editor)).status).toBe(403);
    expect((await put(settings, editor)).status).toBe(403);
    const stored = await ok<AiConfig>('GET', `${base}/ai/config`);
    expect(stored).toMatchObject({ installation_providers: ['openai'], can_store_keys: true });
  });
});

describe('a proposal of the built-in provider', () => {
  it('records the model and what it was given, and shows only once accepted', async () => {
    const { id } = await suggested('pitch');
    expect(await shown('pitch')).toBeUndefined();
    expect(asked[0]!.prompt).toContain('"name":"Jacket"');

    const [proposal] = await proposals();
    expect(proposal).toMatchObject({
      id,
      value: 'Suggested',
      model: 'gpt-4o',
      current_value: null,
      stale: false,
      can_review: true,
      input: { request: { attribute: { code: 'pitch' } }, sent: { prompt: asked[0]!.prompt } }
    });

    expect(await review([id], 'accept')).toMatchObject([{ status: 'accepted' }]);
    expect(await shown('pitch')).toBe('Suggested');
    expect(await proposals()).toEqual([]);
    expect(await proposals('?status=accepted')).toMatchObject([{ id, status: 'accepted' }]);
  });

  it('is refused when the answer is not a value of the attribute', async () => {
    answer = 'I would call it heavy';
    expect((await suggest('weight')).status).toBe(502);
    answer = '{"value": "heavy"}';
    expect((await suggest('weight')).status).toBe(502);
    answer = '{"value": null}';
    expect((await suggest('weight')).status).toBe(502);
    answer = 'Sure: ```json\n{"value": 2}\n```';
    expect((await suggest('weight')).status).toBeLessThan(300);
  });

  it('replaces the open one, and can be made again after one is accepted', async () => {
    await suggested('pitch');
    answer = '{"value": "Second"}';
    const second = await suggested('pitch');
    expect(await proposals()).toMatchObject([{ id: second.id }]);
    await review([second.id], 'accept');

    answer = '{"value": "Third"}';
    const third = await suggested('pitch');
    expect(await shown('pitch')).toBe('Second');
    await review([third.id], 'accept');
    expect(await shown('pitch')).toBe('Third');
  });

  it('takes the place of a value set by hand when accepted, without a conflict', async () => {
    await set('pitch', 'By hand');
    const { id } = await suggested('pitch');
    expect(await review([id], 'accept')).toMatchObject([{ status: 'accepted' }]);
    expect(await shown('pitch')).toBe('Suggested');
    expect(await db.conflicts.listOpenForEntities('default', [record])).toEqual([]);
    const { items } = await ok<{ items: { source: string; actor: string | null }[] }>(
      'GET',
      `${base}/entities/${record}/history?source=ai`
    );
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item).toMatchObject({ source: 'ai:llm', actor: expect.any(String) });
    }
    // A later hand edit wins again
    await set('pitch', 'Again');
    expect(await shown('pitch')).toBe('Again');
  });

  it('is not accepted over a change made since, unless asked to', async () => {
    const { id } = await suggested('pitch');
    await set('pitch', 'Written meanwhile');
    expect(await proposals()).toMatchObject([{ stale: true }]);
    expect(await review([id], 'accept')).toMatchObject([{ status: 'failed', stale: true }]);
    expect(await shown('pitch')).toBe('Written meanwhile');
    expect(await review([id], 'accept', { overwrite_stale: true })).toMatchObject([
      { status: 'accepted' }
    ]);
    expect(await shown('pitch')).toBe('Suggested');
  });

  it('is refused while a source with precedence holds the value', async () => {
    const pitch = (await db.attributes.getAttribute('default', attributes['pitch']!))!;
    await db.attributes.updateAttribute({ ...pitch, sources: ['import:erp', 'ui', '*'] });
    await db.values.upsertCandidate({
      workspace_id: 'default',
      entity_id: record,
      attribute_id: pitch.id,
      locale: '',
      catalog: '',
      channel: '',
      source: 'import:erp',
      state: 'active',
      value: 'From ERP',
      number: null,
      actor: null,
      token: null,
      job: null,
      raw_ref: null,
      source_locale: null,
      source_sequence: null,
      updated_at: now,
      reviewed_by: null,
      reviewed_at: null,
      reviewed_over: null
    });
    const { id } = await suggested('pitch');
    expect(await review([id], 'accept')).toMatchObject([{ status: 'failed', stale: false }]);
    expect(await proposals()).toMatchObject([{ id, status: 'proposed' }]);
  });

  it('is not asked for where the attribute does not let it write', async () => {
    const pitch = (await db.attributes.getAttribute('default', attributes['pitch']!))!;
    await db.attributes.updateAttribute({ ...pitch, sources: ['ui'] });
    expect((await suggest('pitch')).status).toBe(403);
    expect(asked).toEqual([]);
  });

  it('is shown and reviewed only within what a reader can reach', async () => {
    const english = await suggested('name', 'en');
    const swedish = await suggested('name', 'sv-SE');
    const translator = await userWith('translator', 'editor', ['sv-SE']);

    expect(await proposals('', translator)).toMatchObject([{ id: swedish.id }]);
    expect(await review([english.id, swedish.id], 'accept', {}, translator)).toMatchObject([
      { status: 'failed', error: 'Suggestion not found' },
      { status: 'accepted' }
    ]);

    const viewer = await userWith('viewer', 'viewer');
    expect(await proposals('', viewer)).toMatchObject([{ id: english.id, can_review: false }]);
    const response = await call(
      'POST',
      `${base}/ai/proposals/review`,
      { ids: [english.id], decision: 'reject' },
      viewer
    );
    expect(response.status).toBe(403);
  });

  it('is submitted for approval where the change policy has the user propose', async () => {
    const [group] = await db.attributes.listGroups('default');
    // A group policy binds everyone, whoever may save otherwise
    await ok('PUT', `${base}/change-policy`, {
      role_ids: [],
      user_ids: [],
      attribute_group_ids: [group!.id]
    });
    const batch = await suggested('pitch');
    expect((await proposals())[0]).toMatchObject({ id: batch.id, must_propose: true });
    const [result] = await review([batch.id], 'accept');
    expect(result).toMatchObject({
      status: 'proposed',
      change_request_id: expect.any(String)
    });
    expect(await shown('pitch')).toBeUndefined();

    const id = (result as unknown as { change_request_id: string }).change_request_id;
    const request = await ok<{ items: { source: string }[] }>(
      'GET',
      `${base}/change-requests/${id}`
    );
    expect(request.items).toMatchObject([{ source: 'ai:llm', stale: false }]);
    await ok('POST', `${base}/change-requests/${id}/approve`, {});
    expect(await shown('pitch')).toBe('Suggested');
    expect(
      (await db.values.listCandidates('default', [record]))
        .filter(({ attribute_id }) => attribute_id === attributes['pitch'])
        .map(({ source }) => source)
    ).toEqual(['ai:llm']);
  });

  it('is submitted from the record page too, for a user who must propose everything', async () => {
    const editor = await userWith('proposer', 'editor');
    const user = (await db.auth.listUsers()).find(({ username }) => username === 'proposer')!;
    await ok('PUT', `${base}/change-policy`, {
      role_ids: [],
      user_ids: [user.id],
      attribute_group_ids: []
    });
    const made = await suggest('pitch', '*', record, editor);
    expect(made.status).toBe(200);
    const { source } = (await made.json()) as { source: string };
    const accepted = await ok<{ change_request_id: string | null }>(
      'POST',
      `${path('pitch')}/suggestions/${source.replace('ai:', '')}/accept`,
      {},
      editor
    );
    expect(accepted.change_request_id).not.toBeNull();
    expect(await shown('pitch')).toBeUndefined();
  });

  it('is listed in pages', async () => {
    const first = await suggested('pitch');
    const second = await suggested('weight').catch(() => null);
    expect(second).toBeNull();
    answer = '{"value": 3}';
    const third = await suggested('weight');
    const page = await ok<{ items: AiProposal[]; next_cursor: string }>(
      'GET',
      `${base}/ai/proposals?limit=1`
    );
    expect(page.items.map(item => item.id)).toEqual([third.id]);
    expect(
      await proposals(`?limit=1&cursor=${encodeURIComponent(page.next_cursor)}`)
    ).toMatchObject([{ id: first.id }]);
  });

  it('follows its record into a merge', async () => {
    const duplicate = await createRecord();
    await set('name', 'Jacket', 'en', duplicate);
    const { id } = await suggested('pitch', '*', duplicate);
    const { revision } = await ok<{ revision: string }>(
      'POST',
      `${base}/entities/${duplicate}/merge-preview`,
      { into: record }
    );
    await ok('POST', `${base}/entities/${duplicate}/merge`, {
      into: record,
      revision,
      choices: {}
    });
    expect(await proposals()).toMatchObject([{ id, entity: { id: record } }]);
  });
});

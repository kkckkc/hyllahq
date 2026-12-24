import { randomUUID } from 'node:crypto';
import type { Anomaly, AnomalyApplyResult } from '@hyllahq/api-types/anomaliesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { valueHash } from './observations';
import { scanWorkspace } from './scanWorkspace';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

type Listed = {
  items: Anomaly[];
  total: number;
  scanned_at: string | null;
  scanning: boolean;
  ai: { waiting: number } | null;
};

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let weight: string;
let colour: string;
let products: string[];

const call = (method: string, path: string, payload?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });

const json = async <T>(method: string, path: string, payload?: unknown, cookie = admin) => {
  const response = await call(method, `${base}${path}`, payload, cookie);
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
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

const put = (entity: string, attribute: string, value: unknown) =>
  json('PUT', `/entities/${entity}/values/${attribute}/*/*/*`, { value });

const list = (query = '', cookie = admin) =>
  json<Listed>('GET', `/anomalies${query}`, undefined, cookie);

const member = async (role: string, catalogs: string[]) => {
  const username = `${role}-${catalogs.join('-')}`;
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
    [{ role_id: role, catalogs, locales: [], attribute_groups: [] }],
    now
  );
  return login(username);
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  const group = (
    await json<{ id: string }>('POST', '/attribute-groups', { code: 'general', label: 'General' })
  ).id;
  typeId = (
    await json<{ id: string }>('POST', '/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [group]
    })
  ).id;
  const attribute = async (code: string, type: string) =>
    (
      await json<{ id: string }>('POST', '/attributes', {
        code,
        label: code,
        type,
        config: type === 'number' ? { decimals: 0 } : {},
        group_ids: [group]
      })
    ).id;
  weight = await attribute('weight', 'number');
  colour = await attribute('colour', 'text');

  products = [];
  for (let index = 0; index < 9; index++) {
    const { id } = await json<{ id: string }>('POST', '/entities', { entity_type_id: typeId });
    products.push(id);
    await put(id, weight, index === 8 ? 1000 : 100 + index);
    await put(id, colour, index === 0 ? 'navy blue' : 'Navy blue');
  }
});

afterEach(() => db.core.close());

describe('anomalies', () => {
  it('lists what a scan found', async () => {
    expect(await list()).toEqual({
      items: [],
      total: 0,
      scanned_at: null,
      scanning: false,
      ai: null
    });
    await scanWorkspace(db, 'default');
    const found = await list();
    expect(found.total).toBe(2);
    expect(found.scanned_at).not.toBeNull();
    expect(await list('?kind=outlier')).toMatchObject({
      total: 1,
      items: [
        {
          entity_id: products[8],
          attribute_id: weight,
          value: 1000,
          detail: { expected: 104, peers: 8, unit_hint: { factor: 10 } }
        }
      ]
    });
    expect((await list('?kind=spelling_variant')).items[0]).toMatchObject({
      entity_id: products[0],
      detail: { expected: 'Navy blue' }
    });
    expect((await list('?page=2&page_size=1')).items).toHaveLength(1);
  });

  it('keeps a finding dismissed until its value changes', async () => {
    await scanWorkspace(db, 'default');
    const [outlier] = (await list('?kind=outlier')).items;
    await json('POST', '/anomalies/dismiss', { ids: [outlier!.id] });
    await scanWorkspace(db, 'default');
    expect((await list('?kind=outlier')).total).toBe(0);
    expect((await list('?status=dismissed')).total).toBe(1);

    await json('POST', '/anomalies/restore', { ids: [outlier!.id] });
    expect((await list('?kind=outlier')).total).toBe(1);

    await json('POST', '/anomalies/dismiss', { ids: [outlier!.id] });
    await put(products[8]!, weight, 2000);
    await scanWorkspace(db, 'default');
    expect((await list('?kind=outlier')).total).toBe(1);
  });

  it('drops a finding as soon as its value changes', async () => {
    await scanWorkspace(db, 'default');
    await put(products[8]!, weight, 105);
    expect((await list('?kind=outlier')).total).toBe(0);
    expect((await list('?kind=spelling_variant')).total).toBe(1);
  });

  it('leaves out archived records', async () => {
    await scanWorkspace(db, 'default');
    await json('PATCH', `/entities/${products[8]}`, { status: 'archived' });
    expect((await list('?kind=outlier')).total).toBe(0);
  });

  it('shows and changes only what the user reaches', async () => {
    await json('POST', '/catalogs', { code: 'retail', label: 'Retail' });
    await json('POST', '/catalogs', { code: 'trade', label: 'Trade' });
    await db.catalogs.addToCatalog('default', products[0]!, 'retail', now);
    await db.catalogs.addToCatalog('default', products[8]!, 'trade', now);
    await scanWorkspace(db, 'default');
    const [outlier] = (await list('?kind=outlier')).items;

    const editor = await member('editor', ['retail']);
    const seen = await list('', editor);
    expect(seen.total).toBe(1);
    expect(seen.items[0]).toMatchObject({ entity_id: products[0], detail: {} });
    expect(seen.items[0]!.detail.expected).toBeUndefined();
    const hidden = await call('POST', `${base}/anomalies/dismiss`, { ids: [outlier!.id] }, editor);
    expect(hidden.status).toBe(404);
    // The value is shared with other catalogs, so only someone who may change it decides
    const shared = { ids: [seen.items[0]!.id] };
    expect((await call('POST', `${base}/anomalies/dismiss`, shared, editor)).status).toBe(403);
    await json('POST', '/anomalies/dismiss', shared, await member('editor', []));
    expect((await list('', editor)).total).toBe(0);

    const viewer = await member('viewer', []);
    const refused = await call('POST', `${base}/anomalies/dismiss`, { ids: [outlier!.id] }, viewer);
    expect(refused.status).toBe(403);
    expect((await call('POST', `${base}/anomalies/scan`, {}, viewer)).status).toBe(403);
  });

  it('keeps workspaces apart', async () => {
    await scanWorkspace(db, 'default');
    const [outlier] = (await list('?kind=outlier')).items;
    await json<{ id: string }>('POST', '/anomalies/dismiss', { ids: ['unknown', outlier!.id] });
    expect((await list('?status=dismissed')).total).toBe(1);
    expect((await call('GET', '/workspaces/other/anomalies')).status).toBe(404);
  });

  it('queues one scan at a time', async () => {
    const first = await json<{ run_id: string }>('POST', '/anomalies/scan', {});
    const second = await json<{ run_id: string }>('POST', '/anomalies/scan', {});
    expect(second.run_id).toBe(first.run_id);
    expect((await list()).scanning).toBe(true);
  });

  const apply = async (ids: string[], cookie = admin) =>
    (await json<{ results: AnomalyApplyResult[] }>('POST', '/anomalies/apply', { ids }, cookie))
      .results;

  const shown = async (entity: string, attribute: string) =>
    json<{ value: unknown; provenance: { source: string } }>(
      'GET',
      `/entities/${entity}/values/${attribute}/*/*/*`
    );

  /** A finding of the AI check, as its job stores it */
  const contradiction = async (fix?: { value: unknown }) => {
    const [value] = await db.values
      .listCandidates('default', [products[1]!])
      .then(all => all.filter(candidate => candidate.attribute_id === colour));
    await db.anomalies.saveAiChecks(
      'default',
      [{ entity_id: products[1]!, content_hash: 'x' }],
      [
        {
          id: 'contradiction',
          workspace_id: 'default',
          entity_id: products[1]!,
          attribute_id: colour,
          locale: '',
          catalog: '',
          channel: '',
          kind: 'semantic_mismatch',
          currency: '',
          value: value!.value,
          value_hash: valueHash(value!.value),
          detail: { reason: 'Not blue', model: 'model-1', ...(fix ? { fix } : {}) },
          related_attribute_id: weight,
          detected_at: now
        }
      ],
      now
    );
  };

  it('applies obvious fixes, and says what could not be', async () => {
    await scanWorkspace(db, 'default');
    const { items } = await list();
    const byKind = Object.fromEntries(items.map(item => [item.kind, item]));
    expect(byKind['outlier']!.detail.fix).toEqual({ value: 100 });
    expect(byKind['spelling_variant']!.detail.fix).toEqual({ value: 'Navy blue' });
    const results = await apply([...items.map(item => item.id), 'gone']);
    expect(results.filter(result => result.status === 'applied')).toHaveLength(2);
    expect(results.find(result => result.id === 'gone')).toMatchObject({ status: 'failed' });
    expect(await shown(products[8]!, weight)).toMatchObject({
      value: 100,
      provenance: { source: 'ui' }
    });
    expect((await shown(products[0]!, colour)).value).toBe('Navy blue');
    expect((await list()).total).toBe(0);
  });

  it('keeps an applied fix of the model as an accepted AI value', async () => {
    await contradiction({ value: 'Red' });
    const [found] = (await list('?kind=semantic_mismatch')).items;
    expect(found).toMatchObject({
      related_attribute_id: weight,
      detail: { reason: 'Not blue', model: 'model-1', fix: { value: 'Red' } }
    });
    expect(await apply(['contradiction'])).toEqual([
      { id: 'contradiction', status: 'applied', error: null }
    ]);
    expect(await shown(products[1]!, colour)).toMatchObject({
      value: 'Red',
      provenance: { source: 'ai:llm' }
    });
    const [proposal] = await db.ai.listProposals('default', { status: 'accepted', limit: 10 });
    expect(proposal).toMatchObject({
      model: 'model-1',
      input: { anomaly: { reason: 'Not blue' } }
    });
  });

  it('has no fix to apply when the model gave none', async () => {
    await contradiction();
    expect(await apply(['contradiction'])).toMatchObject([
      { status: 'failed', error: 'The finding has no fix' }
    ]);
  });

  it('refuses a fix of a value that has changed', async () => {
    await contradiction({ value: 'Red' });
    // Past the API, so that the finding is left behind
    const [candidate] = (await db.values.listCandidates('default', [products[1]!])).filter(
      row => row.attribute_id === colour
    );
    await db.values.upsertCandidate({ ...candidate!, value: 'Green' });
    expect(await apply(['contradiction'])).toMatchObject([
      { status: 'failed', error: 'The value has changed since it was scanned' }
    ]);
  });

  it('leaves a value that has precedence', async () => {
    await scanWorkspace(db, 'default');
    const [outlier] = (await list('?kind=outlier')).items;
    const [candidate] = (await db.values.listCandidates('default', [products[8]!])).filter(
      row => row.attribute_id === weight
    );
    await json('PATCH', `/attributes/${weight}`, { sources: ['import', 'ui'] });
    await db.values.upsertCandidate({ ...candidate!, source: 'import' });
    const [result] = await apply([outlier!.id]);
    expect(result).toMatchObject({ status: 'failed' });
    expect(result!.error).toContain("'import' has precedence");
  });

  it('proposes the fixes of those who must propose, once', async () => {
    await scanWorkspace(db, 'default');
    const editor = await member('editor', []);
    await json('PUT', '/change-policy', {
      role_ids: ['editor'],
      user_ids: [],
      attribute_group_ids: []
    });
    const [outlier] = (await list('?kind=outlier')).items;
    expect(await apply([outlier!.id], editor)).toMatchObject([{ status: 'proposed' }]);
    expect((await shown(products[8]!, weight)).value).toBe(1000);
    const open = await db.changeRequests.listOpen('default', [products[8]!]);
    expect(open).toMatchObject([{ status: 'pending', title: 'Fix anomalies: weight' }]);
    expect(await apply([outlier!.id], editor)).toMatchObject([
      { status: 'failed', error: 'The fix is already waiting for approval' }
    ]);
  });

  it('keeps a proposed fix of the model as an AI value once approved', async () => {
    await contradiction({ value: 'Red' });
    const editor = await member('editor', []);
    await json('PUT', '/change-policy', {
      role_ids: ['editor'],
      user_ids: [],
      attribute_group_ids: []
    });
    expect(await apply(['contradiction'], editor)).toMatchObject([{ status: 'proposed' }]);
    const [request] = await db.changeRequests.listOpen('default', [products[1]!]);
    await json('POST', `/change-requests/${request!.id}/approve`, {});
    expect(await shown(products[1]!, colour)).toMatchObject({
      value: 'Red',
      provenance: { source: 'ai:llm' }
    });
  });

  it('tells and applies nothing that comes from what the user may not see', async () => {
    await json('POST', '/catalogs', { code: 'retail', label: 'Retail' });
    for (const id of products) await db.catalogs.addToCatalog('default', id, 'retail', now);
    await scanWorkspace(db, 'default');
    await contradiction({ value: 'Red' });
    const editor = await member('editor', ['retail']);
    const { items } = await list('', editor);
    const byKind = Object.fromEntries(items.map(item => [item.kind, item]));
    expect(byKind['outlier']!.detail).toEqual({ unit_hint: { factor: 10 }, fix: { value: 100 } });
    expect(byKind['spelling_variant']!.detail).toEqual({});
    expect(byKind['semantic_mismatch']).toMatchObject({ detail: {}, related_attribute_id: null });
    const viewer = await member('viewer', []);
    const refused = await call('POST', `${base}/anomalies/apply`, { ids: ['x'] }, viewer);
    expect(refused.status).toBe(403);
  });
});

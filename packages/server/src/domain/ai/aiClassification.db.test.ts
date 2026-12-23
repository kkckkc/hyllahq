import { randomUUID } from 'node:crypto';
import type { AiClassification } from '@hyllahq/api-types/aiContract';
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
let admin: string;
let typeId: string;
let defaultFamily: string;
let footwear: string;
let record: string;
let categories: Record<string, string>;
let asked: ModelRequest[];
/** What the model answers; ids are category paths or family codes, put as the prompt's keys. */
let answer: {
  categories?: { id: string; confidence: number; reason?: string }[];
  family?: { id: string; confidence: number } | null;
};
let failing: boolean;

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

const userWith = async (username: string, role: string) => {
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
    [{ role_id: role, catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
  return login(username);
};

/** The key the prompt gives the line ending in `text`, as the model would answer with it. */
const keyIn = (prompt: string, text: string) => {
  const line = prompt.split('\n').find(candidate => candidate.endsWith(`\t${text}`));
  return line?.split('\t')[0] ?? 'unknown';
};

const model = async (request: ModelRequest) => {
  asked.push(request);
  if (failing) throw new Error('The model is down');
  return JSON.stringify({
    categories: (answer.categories ?? []).map(choice => ({
      ...choice,
      id: keyIn(request.prompt, choice.id)
    })),
    family: answer.family
      ? {
          ...answer.family,
          id: keyIn(
            request.prompt,
            `${answer.family.id}\t${answer.family.id[0]!.toUpperCase()}${answer.family.id.slice(1)}`
          )
        }
      : null
  });
};

const createRecord = async () =>
  (await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId })).id;

const classify = (body: object = {}, entity = record, cookie = admin) =>
  call('POST', `${base}/entities/${entity}/ai/classify`, body, cookie);

const classified = async (body: object = {}, entity = record) => {
  const response = await classify(body, entity);
  const parsed = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(parsed)}`);
  return (parsed as { items: AiClassification[] }).items;
};

const listed = async (query = '', cookie = admin) =>
  (
    await ok<{ items: AiClassification[]; next_cursor: string | null }>(
      'GET',
      `${base}/ai/classifications${query}`,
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
    await ok<{ results: { id: string; status: string; stale: boolean; error: string | null }[] }>(
      'POST',
      `${base}/ai/classifications/review`,
      { ids, decision, ...extra },
      cookie
    )
  ).results;

const placedIn = async (entity = record) =>
  (await ok<{ code: string }[]>('GET', `${base}/entities/${entity}/categories`)).map(c => c.code);

const familyOf = async (entity = record) =>
  (await ok<{ family_id: string }>('GET', `${base}/entities/${entity}`)).family_id;

beforeEach(async () => {
  asked = [];
  failing = false;
  answer = {
    categories: [
      { id: 'Apparel > Shoes > Running', confidence: 0.9, reason: 'A running shoe' },
      { id: 'Apparel > Shoes', confidence: 0.6 }
    ],
    family: { id: 'footwear', confidence: 0.4 }
  };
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
  admin = await login('admin');
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'en',
    fallback_code: null,
    enabled: true,
    created_at: now
  });
  const type = await ok<{ id: string; default_family_id: string }>('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    can_be_categorized: true
  });
  typeId = type.id;
  defaultFamily = type.default_family_id;
  footwear = (
    await ok<{ id: string }>('POST', `${base}/entity-types/${typeId}/families`, {
      code: 'footwear',
      label: 'Footwear',
      group_ids: []
    })
  ).id;
  await ok('POST', `${base}/category-trees`, { code: 'master', label: 'Master', kind: 'master' });
  await ok('POST', `${base}/category-trees`, { code: 'shop', label: 'Shop', kind: 'channel' });
  categories = {};
  const add = async (tree: string, code: string, label: string, parent: string | null) => {
    categories[code] = (
      await ok<{ id: string }>('POST', `${base}/category-trees/${tree}/categories`, {
        code,
        label,
        parent_id: parent === null ? null : categories[parent]
      })
    ).id;
  };
  await add('master', 'apparel', 'Apparel', null);
  await add('master', 'shoes', 'Shoes', 'apparel');
  await add('master', 'running', 'Running', 'shoes');
  await add('master', 'bags', 'Bags', null);
  await add('shop', 'sale', 'Sale', null);
  record = await createRecord();
});

afterEach(() => db.core.close());

describe('AI classification', () => {
  it('proposes categories of the master taxonomy and a family, with confidence', async () => {
    const items = await classified();
    expect(items).toMatchObject([
      {
        kind: 'category',
        tree: { code: 'master', label: 'Master' },
        target: { code: 'running', path: ['Apparel', 'Shoes', 'Running'] },
        confidence: 0.9,
        confidence_level: 'high',
        reason: 'A running shoe',
        provider: 'llm',
        status: 'proposed',
        can_review: true,
        current: { in_category: false }
      },
      { kind: 'category', target: { code: 'shoes' }, confidence_level: 'medium' },
      {
        kind: 'family',
        tree: null,
        target: { id: footwear, label: 'Footwear' },
        confidence_level: 'low',
        current: { family: { id: defaultFamily } },
        stale: false
      }
    ]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.prompt).toContain('Apparel > Shoes > Running');
    expect(asked[0]!.prompt).not.toContain('Sale');
    expect(await listed()).toHaveLength(3);
    expect(await ok<{ ai_classifications: number }>('GET', `${base}/home/attention`)).toMatchObject(
      { ai_classifications: 3 }
    );
    // Nothing changes until it is accepted
    expect(await placedIn()).toEqual([]);
    expect(await familyOf()).toBe(defaultFamily);
  });

  it('chooses from the tree asked for, and only the kinds asked for', async () => {
    answer = { categories: [{ id: 'Sale', confidence: 0.7 }], family: null };
    const items = await classified({ tree: 'shop', kinds: ['category'] });
    expect(items).toMatchObject([{ tree: { code: 'shop' }, target: { code: 'sale' } }]);
    expect(asked[0]!.prompt).not.toContain('Families');
  });

  it('replaces its open proposals for the record, kind and tree', async () => {
    const [first] = await classified();
    answer = { categories: [{ id: 'Bags', confidence: 0.5 }], family: null };
    await classified({ kinds: ['category'] });
    const open = await listed();
    expect(open.map(item => item.target.code).sort()).toEqual(['bags', 'footwear']);
    expect(await listed('?status=replaced')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: first!.id })])
    );
  });

  it('does not offer categories retired from their taxonomy', async () => {
    const running = (await db.categories.getCategory('default', categories['running']!))!;
    await db.categories.saveImportedCategories([{ ...running, retired_at: new Date() }]);
    const items = await classified({ kinds: ['category'] });
    expect(asked[0]!.prompt).not.toContain('Apparel > Shoes > Running');
    expect(items.map(item => item.target.code)).toEqual(['shoes']);
  });

  it('does not suggest categories for a type that cannot be categorized', async () => {
    const brand = await ok<{ id: string }>('POST', `${base}/entity-types`, {
      code: 'uncategorized',
      label: 'Uncategorized'
    });
    const record = await ok<{ id: string }>('POST', `${base}/entities`, {
      entity_type_id: brand.id
    });
    const response = await call('POST', `${base}/entities/${record.id}/ai/classify`, {
      kinds: ['category']
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('cannot be placed in categories');
  });

  it('does not propose what the record already has', async () => {
    await ok('POST', `${base}/entities/${record}/categories`, { category_id: categories['shoes'] });
    answer.family = { id: 'default', confidence: 0.9 };
    const items = await classified();
    expect(items.map(item => item.target.code)).toEqual(['running']);
    expect(asked[0]!.prompt).toContain('The record is already in:');
  });

  it('adds the record to an accepted category and keeps the others', async () => {
    await ok('POST', `${base}/entities/${record}/categories`, { category_id: categories['bags'] });
    const [running] = await classified({ kinds: ['category'] });
    expect(await review([running!.id], 'accept')).toMatchObject([{ status: 'accepted' }]);
    expect((await placedIn()).sort()).toEqual(['bags', 'running']);
    const history = await ok<{ items: { message: string | null }[] }>(
      'GET',
      `${base}/entities/${record}/history`
    );
    expect(history.items[0]!.message).toMatch(/Accepted an AI classification/);
    expect(await ok('GET', `${base}/entities/${record}/history?source=ai`)).toMatchObject({
      total: 1,
      items: [{ message: history.items[0]!.message }]
    });
    expect(await listed('?status=accepted')).toMatchObject([
      { id: running!.id, decided_by: { name: 'admin' }, current: { in_category: true } }
    ]);
  });

  it('changes the family when accepted, unless it changed since', async () => {
    const family = (await classified({ kinds: ['family'] }))[0]!;
    expect(await review([family.id], 'accept')).toMatchObject([{ status: 'accepted' }]);
    expect(await familyOf()).toBe(footwear);

    const other = await createRecord();
    const proposal = (await classified({ kinds: ['family'] }, other))[0]!;
    const third = await ok<{ id: string }>('POST', `${base}/entity-types/${typeId}/families`, {
      code: 'boots',
      label: 'Boots',
      group_ids: []
    });
    await ok('PATCH', `${base}/entities/${other}`, { family_id: third.id });
    expect(await listed(`?entity_id=${other}`)).toMatchObject([{ stale: true }]);
    expect(await review([proposal.id], 'accept')).toMatchObject([
      { status: 'failed', stale: true }
    ]);
    expect(await familyOf(other)).toBe(third.id);
    expect(await review([proposal.id], 'accept', { overwrite_stale: true })).toMatchObject([
      { status: 'accepted' }
    ]);
    expect(await familyOf(other)).toBe(footwear);
  });

  it('reviews many at once, each on its own, and filters by confidence', async () => {
    const items = await classified();
    expect((await listed('?min_confidence=0.8')).map(item => item.target.code)).toEqual([
      'running'
    ]);
    expect((await listed('?kind=family')).map(item => item.kind)).toEqual(['family']);
    const [running, shoes] = items;
    await review([shoes!.id], 'reject');
    const results = await review([running!.id, shoes!.id, 'missing'], 'accept');
    expect(results).toMatchObject([
      { id: running!.id, status: 'accepted' },
      { id: shoes!.id, status: 'failed', error: 'The suggestion has already been decided' },
      { id: 'missing', status: 'failed', error: 'Suggestion not found' }
    ]);
    expect(await placedIn()).toEqual(['running']);
  });

  it('lets viewers read but not classify or review', async () => {
    const [proposal] = await classified();
    const viewer = await userWith('viewer', 'viewer');
    expect((await classify({}, record, viewer)).status).toBe(403);
    const seen = await listed('', viewer);
    expect(seen).toHaveLength(3);
    expect(seen.find(item => item.id === proposal!.id)).toMatchObject({ can_review: false });
    expect(
      (
        await call(
          'POST',
          `${base}/ai/classifications/review`,
          { ids: [proposal!.id], decision: 'accept' },
          viewer
        )
      ).status
    ).toBe(403);
  });

  it('says why a record cannot be classified', async () => {
    expect((await classify({ tree: 'nope' })).status).toBe(400);
    const other = await ok<{ id: string }>('POST', `${base}/entity-types`, {
      code: 'brand',
      label: 'Brand'
    });
    const brand = (
      await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: other.id })
    ).id;
    expect((await classify({ kinds: ['family'] }, brand)).status).toBe(400);
    failing = true;
    expect((await classify()).status).toBe(502);
    expect(await listed()).toEqual([]);
  });

  it('tells which providers can classify', async () => {
    expect(
      await ok<{ providers: { code: string; classifies: boolean }[] }>('GET', `${base}/ai/status`)
    ).toMatchObject({ providers: [{ code: 'llm', classifies: true }] });
  });

  it('follows its record into a merge', async () => {
    const duplicate = await createRecord();
    const [proposal] = await classified({ kinds: ['category'] }, duplicate);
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
    expect(await listed()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: proposal!.id,
          entity: expect.objectContaining({ id: record })
        })
      ])
    );
  });
});

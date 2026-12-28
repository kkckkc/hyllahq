import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { reconcileWorkspace } from '../categories/smartCategories';
import { createSmartCategoryJob } from '../categories/smartCategoryJob';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default/catalogs';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;
let memberId: string;

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  const memberUser = await db.auth.createUser({
    id: randomUUID(),
    username: 'member',
    email: null,
    display_name: 'member',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: new Date(),
    updated_at: new Date()
  });
  memberId = memberUser.id;
  await db.workspaces.setMemberRoles('default', memberUser.id, ['viewer'], new Date());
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
  admin = await login('admin');
  member = await login('member');
});

afterEach(() => db.core.close());

const createCatalog = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', base, { label: body['code'], ...body }, cookie);

const ws = '/workspaces/default';
let type: string;

const json = async <T>(response: Response | Promise<Response>, status = 200): Promise<T> => {
  const settled = await response;
  expect(settled.status, await settled.clone().text()).toBe(status);
  return (await settled.json()) as T;
};

const createType = async (code: string) =>
  (
    await json<{ id: string }>(
      call('POST', `${ws}/entity-types`, { code, label: code, can_be_categorized: true }),
      201
    )
  ).id;

const createRecord = async (status = 'active', entity_type_id = type) =>
  (await json<{ id: string }>(call('POST', `${ws}/entities`, { entity_type_id, status }), 201)).id;

const setStatus = async (id: string, status: 'draft' | 'active') =>
  db.entities.updateEntity({ ...(await db.entities.getEntity('default', id))!, status });

const statusIs = (value: string) => ({ field: 'status', op: 'any_of', values: [value] });
const following = (conditions: unknown[], entity_type_id = type) => ({
  entity_type_id,
  record_filter: { match: 'all', conditions }
});

const members = (code = 'sweden') => db.catalogs.listEntityIds('default', code);
const sorted = (...ids: string[]) => ids.toSorted();
const patch = (code: string, body: unknown) => call('PATCH', `${base}/${code}`, body);
const setMode = (id: string, mode: string, code = 'sweden') =>
  call('PUT', `${ws}/entities/${id}/catalogs/${code}`, { mode });
const settingOf = async (id: string, code = 'sweden') =>
  (
    await json<{ code: string; mode: string; by_rule: boolean; included: boolean }[]>(
      call('GET', `${ws}/entities/${id}/catalog-assortment`)
    )
  ).find(one => one.code === code)!;

const createCategory = async (code: string, body: Record<string, unknown> = {}) =>
  (
    await json<{ id: string }>(
      call('POST', `${ws}/category-trees/master/categories`, { code, label: code, ...body }),
      201
    )
  ).id;

beforeEach(async () => {
  type = await createType('product');
});

describe('catalog conditions', () => {
  it('fills a catalog, follows changes to records, and says so on the record', async () => {
    const [ready, draft] = [await createRecord(), await createRecord('draft')];
    const created = await json<{ criteria: unknown }>(
      createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] }),
      201
    );
    expect(created.criteria).toEqual([following([statusIs('active')])]);
    expect(await members()).toEqual([ready]);
    expect(await settingOf(ready)).toMatchObject({ mode: 'inherit', by_rule: true });
    expect(await settingOf(draft)).toMatchObject({ mode: 'inherit', by_rule: false });

    await setStatus(ready, 'draft');
    await setStatus(draft, 'active');
    expect(await reconcileWorkspace(db, 'default')).toBe(2);
    expect(await members()).toEqual([draft]);
    expect(await reconcileWorkspace(db, 'default')).toBe(0);

    const audit = await call('GET', `${ws}/audit?kind=catalog`);
    expect(await audit.text()).toContain('criteria');
  });

  it('keeps types without conditions by hand', async () => {
    const brands = await createType('brand');
    const [brand, other, product] = [
      await createRecord('draft', brands),
      await createRecord('active', brands),
      await createRecord('draft')
    ];
    await createCatalog({ code: 'sweden' });
    for (const id of [brand, product]) await setMode(id, 'include');
    await json(patch('sweden', { criteria: [following([statusIs('active')])] }));
    expect(await members()).toEqual([brand]);
    expect(await settingOf(other)).toMatchObject({ mode: 'exclude', follows_rule: false });

    const both = [following([statusIs('active')]), following([statusIs('active')], brands)];
    await json(patch('sweden', { criteria: both }));
    expect(await members()).toEqual([other]);
    expect((await patch('sweden', { criteria: [both[0], both[0]] })).status).toBe(400);
  });

  it('keeps the records when it is filled by hand again', async () => {
    const [ready, kept] = [await createRecord(), await createRecord()];
    await createCatalog({ code: 'sweden', criteria: [following([])] });
    await json(setMode(kept, 'exclude'));
    await json(patch('sweden', { criteria: null }));
    expect(await members()).toEqual([ready]);
    expect(await settingOf(ready)).toMatchObject({ mode: 'include', by_rule: false });
    expect(await db.catalogs.listOverrides('default', [kept])).toEqual([]);
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(409);
  });

  it('lets what is set by hand win over the conditions', async () => {
    const [ready, draft] = [await createRecord(), await createRecord('draft')];
    await createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] });
    await json(setMode(ready, 'exclude'));
    await json(setMode(draft, 'include'));
    await reconcileWorkspace(db, 'default');
    expect(await members()).toEqual([draft]);
    const listed = await json<{ total: number; items: unknown[] }>(
      call('GET', `${base}/sweden/exceptions`)
    );
    expect(listed.total).toBe(2);
    expect(listed.items).toEqual(
      expect.arrayContaining([
        { id: ready, entity_type_id: type, title: null, mode: 'exclude' },
        { id: draft, entity_type_id: type, title: null, mode: 'include' }
      ])
    );

    await json(setMode(ready, 'inherit'));
    await json(setMode(draft, 'inherit'));
    expect(await members()).toEqual([ready]);
    // Nothing set by hand is left, so what the conditions placed goes with the catalog
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(200);
  });

  it('includes variants with their product, unless they are kept out', async () => {
    const product = await createRecord();
    const variants = [randomUUID(), randomUUID()];
    for (const id of variants) {
      const parent = (await db.entities.getEntity('default', product))!;
      await db.entities.createEntity({ ...parent, id, parent_id: product });
    }
    await createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] });
    expect(await members()).toEqual(sorted(product, ...variants));
    expect(await settingOf(variants[0]!)).toMatchObject({ mode: 'inherit', by_rule: true });
    await json(setMode(variants[0]!, 'exclude'));
    await reconcileWorkspace(db, 'default');
    expect(await members()).toEqual(sorted(product, variants[1]!));
  });

  it('previews exactly what saving does', async () => {
    const [stays, leaves, pinned, joins, barred] = [
      await createRecord(),
      await createRecord('draft'),
      await createRecord('draft'),
      await createRecord(),
      await createRecord()
    ];
    await createCatalog({ code: 'sweden' });
    for (const id of [stays, leaves, pinned]) await json(setMode(id, 'include'));
    const change = {
      criteria: [following([statusIs('active')])],
      exceptions: [
        { entity_id: pinned, mode: 'include' },
        { entity_id: barred, mode: 'exclude' }
      ]
    };
    const preview = () =>
      json(call('POST', `${ws}/catalog-rule-preview`, { catalog: 'sweden', ...change }));
    expect(await preview()).toMatchObject({
      total: 3,
      joins: 1,
      leaves: 1,
      status_counts: { active: 3, draft: 0 },
      types: [{ entity_type_id: type, total: 3, condition_counts: [3] }]
    });
    await json(patch('sweden', change));
    expect(await members()).toEqual(sorted(stays, pinned, joins));
    expect(await preview()).toMatchObject({ joins: 0, leaves: 0 });

    const back = [
      { entity_id: pinned, mode: 'inherit' },
      { entity_id: barred, mode: 'inherit' }
    ];
    await json(patch('sweden', { exceptions: back }));
    expect(await members()).toEqual(sorted(stays, joins, barred));
  });

  it('gives members, filters and roles the same records as adding by hand', async () => {
    const [ready, draft] = [await createRecord(), await createRecord('draft')];
    await createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] });
    await db.workspaces.setMemberGrants(
      'default',
      memberId,
      [{ role_id: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      new Date()
    );
    const listed = await json<{ items: { entity: { id: string } }[] }>(
      call('GET', `${ws}/entities/search?entity_type_id=${type}&catalog=sweden`)
    );
    expect(listed.items.map(({ entity }) => entity.id)).toEqual([ready]);
    expect((await call('GET', `${ws}/entities/${ready}`, undefined, member)).status).toBe(200);
    expect((await call('GET', `${ws}/entities/${draft}`, undefined, member)).status).toBe(404);
  });

  it('leaves the records alone when a condition cannot be used, and refuses to save it', async () => {
    await json(
      call('POST', `${ws}/category-trees`, { code: 'master', label: 'M', kind: 'master' }),
      201
    );
    const shoes = await createCategory('shoes');
    const product = await createRecord();
    await json(call('POST', `${ws}/entities/${product}/categories`, { category_id: shoes }));
    const criteria = [following([{ field: 'category', op: 'any_of', values: [shoes] }])];
    await json(createCatalog({ code: 'sweden', criteria }), 201);
    expect(await members()).toEqual([product]);

    await json(call('DELETE', `${ws}/entities/${product}/categories/${shoes}`));
    await json(call('DELETE', `${ws}/categories/${shoes}`));
    await reconcileWorkspace(db, 'default');
    expect(await members()).toEqual([product]);
    expect(await json(call('GET', `${base}/sweden/problems`))).toEqual([
      { entity_type_id: type, condition: 0, kind: 'missing' }
    ]);
    expect((await patch('sweden', { criteria })).status).toBe(400);
    expect((await patch('sweden', { label: 'Sverige' })).status).toBe(200);
    const readiness = { field: 'readiness', channel: 'web', locale: '', value: 'ready' };
    expect((await patch('sweden', { criteria: [following([readiness])] })).status).toBe(400);
  });

  it('refuses conditions that lead back to the catalog', async () => {
    const inCatalog = (code: string) => ({ field: 'catalog', op: 'any_of', values: [code] });
    const inCategory = (id: string) => ({ field: 'category', op: 'any_of', values: [id] });
    await createCatalog({ code: 'sweden' });
    await createCatalog({ code: 'norway' });
    expect((await patch('sweden', { criteria: [following([inCatalog('sweden')])] })).status).toBe(
      409
    );

    await json(patch('sweden', { criteria: [following([inCatalog('norway')])] }));
    expect((await patch('norway', { criteria: [following([inCatalog('sweden')])] })).status).toBe(
      409
    );
    expect((await db.catalogs.getCatalog('default', 'norway'))?.criteria).toBeNull();

    // Through a channel, also when the channel changes catalog afterwards
    const web = { code: 'web', label: 'Web', catalog_code: 'norway' };
    await json(call('POST', `${ws}/channels`, web), 201);
    const inChannel = { field: 'channel', channel: 'web' };
    expect((await patch('norway', { criteria: [following([inChannel])] })).status).toBe(409);
    await json(patch('sweden', { criteria: [following([inChannel])] }));
    expect((await call('PATCH', `${ws}/channels/web`, { catalog_code: 'sweden' })).status).toBe(
      409
    );

    // Through a smart category, also when it is moved below one that is asked for
    await json(
      call('POST', `${ws}/category-trees`, { code: 'master', label: 'M', kind: 'master' }),
      201
    );
    const shoes = await createCategory('shoes');
    const smart = await createCategory('smart', { criteria: following([inCatalog('sweden')]) });
    expect((await patch('sweden', { criteria: [following([inCategory(smart)])] })).status).toBe(
      409
    );
    await json(patch('sweden', { criteria: [following([inCategory(shoes)])] }));
    const moved = await call('POST', `${ws}/categories/${smart}/move`, { parent_id: shoes });
    expect(moved.status, await moved.text()).toBe(409);
  });

  it('settles what depends on another catalog in one run', async () => {
    const product = await createRecord('draft');
    await createCatalog({ code: 'zebra', criteria: [following([statusIs('active')])] });
    await createCatalog({
      code: 'alpha',
      criteria: [following([{ field: 'catalog', op: 'any_of', values: ['zebra'] }])]
    });
    await setStatus(product, 'active');
    await reconcileWorkspace(db, 'default');
    expect([await members('zebra'), await members('alpha')]).toEqual([[product], [product]]);
  });

  it('is followed by the job, also in a workspace without smart categories', async () => {
    const id = await createRecord('draft');
    await json(createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] }), 201);
    expect(await db.categories.listSmartWorkspaceIds()).toEqual([]);
    await setStatus(id, 'active');
    const run = () =>
      createSmartCategoryJob(db).handler({ signal: new AbortController().signal } as never);
    expect(await run()).toEqual({ changed: 1, failed: 0 });
    expect(await members()).toEqual([id]);
    expect(await run()).toEqual({ changed: 0, failed: 0 });
  });

  it('restores what was set by hand and leaves the rest to the conditions', async () => {
    const product = await createRecord();
    await createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] });
    const history = `${ws}/entities/${product}/history`;
    const latest = async () =>
      (await json<{ items: { sequence: number }[] }>(call('GET', history))).items[0]!.sequence;
    const placed = await latest();
    await json(setMode(product, 'exclude'));
    const excluded = await latest();
    expect(await members()).toEqual([]);
    await json(call('POST', `${history}/${placed}/restore`));
    expect(await settingOf(product)).toMatchObject({ mode: 'inherit', by_rule: true });
    await json(call('POST', `${history}/${excluded}/restore`));
    expect(await settingOf(product)).toMatchObject({ mode: 'exclude', included: false });
  });

  it('moves only what was set by hand in a merge', async () => {
    const merge = async (from: string, into: string) => {
      const { revision } = await json<{ revision: string }>(
        call('POST', `${ws}/entities/${from}/merge-preview`, { into })
      );
      await json(call('POST', `${ws}/entities/${from}/merge`, { into, revision, choices: {} }));
    };
    await createCatalog({ code: 'sweden', criteria: [following([statusIs('active')])] });
    const [ready, draft, pinned, other] = [
      await createRecord(),
      await createRecord('draft'),
      await createRecord('draft'),
      await createRecord('draft')
    ];
    await reconcileWorkspace(db, 'default');
    await json(setMode(pinned, 'include'));
    await merge(ready, draft);
    expect(await settingOf(draft)).toMatchObject({ mode: 'inherit', included: false });
    await merge(pinned, other);
    expect(await settingOf(other)).toMatchObject({ mode: 'include', included: true });
  });
});

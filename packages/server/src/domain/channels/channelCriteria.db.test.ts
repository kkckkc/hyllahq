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
import { createReadinessEvaluator } from '../readiness/readinessEvaluator';
import { buildPublication, publicationOf } from '../releases/publicationPlan';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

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
  call('POST', `${ws}/catalogs`, { label: body['code'], ...body }, cookie);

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

const variantOf = async (product: string) => {
  const parent = (await db.entities.getEntity('default', product))!;
  const id = randomUUID();
  await db.entities.createEntity({ ...parent, id, parent_id: product });
  return id;
};

const sorted = (...ids: string[]) => ids.toSorted();
const channelPath = `${ws}/channels`;
const createChannel = (body: Record<string, unknown> = {}) =>
  json(
    call('POST', channelPath, { code: 'web', label: 'Web', locale_codes: ['en'], ...body }),
    201
  );
const narrow = (criteria: unknown, code = 'web') =>
  call('PATCH', `${channelPath}/${code}`, { criteria });
const include = (id: string, code = 'sweden') =>
  json(call('PUT', `${ws}/entities/${id}/catalogs/${code}`, { mode: 'include' }));

const exported = async (code = 'web', cookie = admin) =>
  (
    await json<{ entity_id: string }[]>(
      call('GET', `${channelPath}/${code}/export`, undefined, cookie)
    )
  )
    .map(row => row.entity_id)
    .toSorted();
const readiness = async (id: string) =>
  (
    await json<{ channels: { channel: string; included: boolean; left_out_by: string | null }[] }>(
      call('GET', `${ws}/entities/${id}/readiness`)
    )
  ).channels.find(one => one.channel === 'web')!;
const onlyActive = () => [following([statusIs('active')])];

describe('channel conditions', () => {
  beforeEach(async () => {
    type = await createType('product');
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'en',
      label: 'English',
      fallback_code: null,
      enabled: true,
      review_translations: false,
      created_at: new Date()
    });
  });

  it('sends the same without conditions, and only what matches with them', async () => {
    const [kept, dropped] = [await createRecord(), await createRecord('draft')];
    await createChannel();
    const all = await exported();
    expect(await readiness(dropped)).toMatchObject({ included: true, left_out_by: null });
    expect(await json(call('GET', channelPath))).toMatchObject([{ criteria: null }]);

    const criteria = onlyActive();
    expect(await json(narrow(criteria))).toMatchObject({ criteria });
    expect(await db.channels.listProducts('default', 'web')).toEqual([kept]);
    expect(await exported()).toEqual([kept]);
    expect(await readiness(kept)).toMatchObject({ included: true, left_out_by: null });
    expect(await readiness(dropped)).toMatchObject({
      included: false,
      left_out_by: 'conditions'
    });

    // Something else that is saved leaves them alone
    await json(call('PATCH', `${channelPath}/web`, { label: 'Shop' }));
    expect(await exported()).toEqual([kept]);
    await json(narrow(null));
    expect(await exported()).toEqual(all);
    expect(await db.channels.listProducts('default', 'web')).toEqual([]);
  });

  it('never adds to the catalog, takes variants along and leaves other types alone', async () => {
    const other = await createType('brand');
    const [inside, outside] = [await createRecord(), await createRecord()];
    const [red, blue] = [await variantOf(inside), await variantOf(inside)];
    const brand = await createRecord('draft', other);
    await createCatalog({ code: 'sweden' });
    await include(red);
    await include(brand);
    await createChannel({
      catalog_code: 'sweden',
      syndication_level: 1,
      criteria: onlyActive()
    });
    expect(await db.channels.listProducts('default', 'web')).toEqual(sorted(inside, outside));
    expect(await exported()).toEqual(sorted(red, brand));
    expect(await readiness(outside)).toMatchObject({ left_out_by: 'catalog' });
    expect(blue).not.toBe(red);

    // The product no longer matches, so its variant is not sent either
    await setStatus(inside, 'draft');
    await reconcileWorkspace(db, 'default');
    expect(await exported()).toEqual([brand]);
    expect(await readiness(inside)).toMatchObject({ left_out_by: 'conditions' });
  });

  it('holds a new product back until it is known to match', async () => {
    await createChannel({ criteria: onlyActive() });
    const id = await createRecord();
    expect(await exported()).toEqual([]);
    const run = () =>
      createSmartCategoryJob(db).handler({ signal: new AbortController().signal } as never);
    expect(await run()).toEqual({ changed: 1, failed: 0 });
    expect(await exported()).toEqual([id]);
    expect(await run()).toEqual({ changed: 0, failed: 0 });
  });

  it('takes a product off its targets, and tells why a release leaves it out', async () => {
    const [kept, dropped] = [await createRecord(), await createRecord()];
    const { family_id } = (await db.entities.getEntity('default', kept))!;
    const inFamily = following([{ field: 'family', op: 'any_of', values: [family_id] }]);
    await createChannel({ criteria: [inFamily] });
    const target = await json<{ id: string }>(
      call('POST', `${channelPath}/web/deliveries`, {
        name: 'Feed',
        method: 'file',
        locale: 'en',
        follows: 'releases'
      }),
      201
    );
    const sent = (id: string) => ({
      entity_id: id,
      root_id: id,
      history_sequence: null,
      row: { entity_id: id, level: 0, values: {} }
    });
    await db.listings.record(
      'default',
      target.id,
      [sent(kept), sent(dropped)],
      'run',
      null,
      new Date()
    );
    const pending = async () =>
      (await db.listings.pending('default', target.id)).map(one => one.entity_id);
    expect(await pending()).toEqual([]);

    const shoes = await json<{ id: string }>(
      call('POST', `${ws}/entity-types/${type}/families`, { code: 'shoes', label: 'Shoes' }),
      201
    );
    const moved = (await db.entities.getEntity('default', dropped))!;
    await db.entities.updateEntity({ ...moved, family_id: shoes.id });
    await reconcileWorkspace(db, 'default');
    expect(await pending()).toEqual([dropped]);

    const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 10 });
    while ((await evaluator.tick()) > 0);
    const forecast = await json(
      call('POST', `${ws}/releases/preview/blockers`, {
        selection: { entity_type_id: type, ids: [kept, dropped] },
        targets: [target.id]
      })
    );
    const issue = {
      product_id: dropped,
      entity_id: dropped,
      reason: { kind: 'outside_conditions' }
    };
    // Which is how the channel is meant to work, so nothing is held back
    expect(forecast).toMatchObject({
      products: 1,
      blocked: 0,
      issues: [],
      places: [{ outside: 1, blocked: 0 }]
    });
    const { issues, products } = await buildPublication(
      db,
      {
        id: randomUUID(),
        release_id: randomUUID(),
        workspace_id: 'default',
        channel_code: 'web',
        locale: 'en',
        name: 'Release',
        created_at: new Date(),
        job_run_id: null,
        selection: { entity_type_id: type, ids: [kept, dropped] },
        created_by: (await db.auth.getUserByUsername('admin'))!.id,
        token_id: null
      },
      publicationOf({
        publication: JSON.stringify({
          options: { timing: { mode: 'now' }, targets: [target.id] },
          state: 'checking',
          targets: []
        })
      })!,
      new Date(),
      new AbortController().signal,
      { schemas: new Map() }
    );
    expect(issues).toMatchObject([issue]);
    expect(products).toEqual(expect.arrayContaining([kept, dropped]));
  });

  it('counts what it narrows to, in reach of who asks', async () => {
    const [first, second] = [await createRecord(), await createRecord('draft')];
    await variantOf(first);
    const outside = await createRecord();
    await createRecord('active', await createType('brand'));
    await createCatalog({ code: 'sweden' });
    await include(first);
    await include(second);
    const preview = (catalog_code: string | null, cookie = admin) =>
      json(
        call(
          'POST',
          `${ws}/channel-criteria-preview`,
          { catalog_code, criteria: onlyActive() },
          cookie
        )
      );
    expect(await preview('sweden')).toMatchObject({
      in_catalog: 3,
      matching: 2,
      products: 1,
      types: [{ entity_type_id: type, total: 1, condition_counts: [1] }],
      sample: [{ id: first }]
    });
    expect(await preview(null)).toMatchObject({ in_catalog: 4, matching: 3, products: 2 });

    // Someone who only sees another catalog learns nothing of the rest
    await createCatalog({ code: 'norway' });
    await include(outside, 'norway');
    const role = await json<{ id: string }>(
      call('POST', `${ws}/roles`, {
        label: 'Norway',
        capabilities: ['workspace.view', 'data.view']
      }),
      201
    );
    await db.workspaces.setMemberGrants(
      'default',
      memberId,
      [{ role_id: role.id, catalogs: ['norway'], locales: [], attribute_groups: [] }],
      new Date()
    );
    expect(await preview('sweden', member)).toMatchObject({ in_catalog: 0, matching: 0 });
    expect(await preview(null, member)).toMatchObject({ in_catalog: 1, matching: 1 });
  });

  it('refuses circles and conditions that cannot be used', async () => {
    const inChannel = (channel: string) => following([{ field: 'channel', channel }]);
    await createChannel();
    await createChannel({ code: 'app', criteria: [inChannel('web')] });
    expect((await narrow([inChannel('web')])).status).toBe(409);
    expect((await narrow([inChannel('app')])).status).toBe(409);
    expect((await db.locales.getChannel('default', 'web'))?.criteria).toBeNull();
    const ready = { field: 'readiness', channel: 'web', locale: '', value: 'ready' };
    expect((await narrow([following([ready])])).status).toBe(400);
    expect((await narrow([following([statusIs('active')], 'gone')])).status).toBe(400);
    expect((await narrow(onlyActive(), 'gone')).status).toBe(404);

    // What another channel sends is settled first
    const id = await createRecord();
    await json(narrow(onlyActive()));
    await reconcileWorkspace(db, 'default');
    expect(await exported('app')).toEqual([id]);
  });

  it('goes on sending what matched last when a condition cannot be used', async () => {
    const product = await createRecord();
    await createCatalog({ code: 'sweden' });
    await include(product);
    const inSweden = following([{ field: 'catalog', op: 'any_of', values: ['sweden'] }]);
    await createChannel({ criteria: [inSweden] });
    expect(await exported()).toEqual([product]);
    expect(await json(call('GET', `${channelPath}/web/problems`))).toEqual([]);
    await db.catalogs.removeFromCatalog('default', product, 'sweden');
    await json(call('DELETE', `${ws}/catalogs/sweden`));
    await reconcileWorkspace(db, 'default');
    expect(await exported()).toEqual([product]);
    expect(await json(call('GET', `${channelPath}/web/problems`))).toEqual([
      { entity_type_id: type, condition: 0, kind: 'missing' }
    ]);
  });
});

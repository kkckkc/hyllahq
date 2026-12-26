import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;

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

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  const now = new Date();
  const memberUser = await db.auth.createUser({
    id: randomUUID(),
    username: 'member',
    email: null,
    display_name: 'member',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const base = '/workspaces/default';

const create = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', `${base}/attributes`, body, cookie);

const colour = {
  code: 'colour',
  label: 'Colour',
  type: 'select',
  config: {
    options: [
      { code: 'red', label: 'Red' },
      { code: 'blue', label: 'Blue' }
    ]
  }
};

describe('attributes API', () => {
  it('requires a signed in user', async () => {
    expect((await call('GET', `${base}/attributes`, undefined, '')).status).toBe(401);
  });

  it('lists workspaces', async () => {
    const response = await call('GET', '/workspaces', undefined, member);
    expect(await response.json()).toMatchObject([{ id: 'default', name: 'Default' }]);
    expect((await call('GET', '/workspaces/nope/attributes')).status).toBe(404);
  });

  it('creates every type of attribute', async () => {
    const bodies = [
      { code: 'name', type: 'text', config: { max_length: 100 } },
      { code: 'story', type: 'rich_text', config: {} },
      {
        code: 'rating',
        type: 'number',
        config: { decimals: 1, min: 0, max: 5 }
      },
      {
        code: 'width',
        type: 'measurement',
        config: { family: 'length', default_unit: 'cm' }
      },
      colour,
      {
        code: 'tags',
        type: 'multi_select',
        config: { options: [{ code: 'a', label: 'A' }] }
      },
      { code: 'organic', type: 'boolean', config: {} },
      { code: 'launch', type: 'date', config: {} },
      { code: 'price', type: 'price', config: { currencies: ['EUR', 'SEK'] } },
      { code: 'hero', type: 'asset_reference', config: {} }
    ];
    for (const body of bodies) {
      const response = await create({ label: body.code, ...body });
      expect(response.status, body.code).toBe(201);
    }

    const list = await (await call('GET', `${base}/attributes`, undefined, member)).json();
    expect(list.map((a: { code: string }) => a.code)).toEqual(bodies.map(b => b.code));
    expect(list[4]).toMatchObject({
      workspace: 'default',
      description: '',
      group_ids: [],
      archived: false,
      config: { options: [{ code: 'red', retired: false }, { code: 'blue' }] }
    });
  });

  it('refuses invalid definitions', async () => {
    const invalid: Record<string, unknown>[] = [
      { code: 'Bad Code', label: 'x', type: 'text', config: {} },
      { code: 'a', label: 'x', type: 'nope', config: {} },
      { code: 'a', label: 'x', type: 'number', config: { min: 5, max: 1 } },
      {
        code: 'a',
        label: 'x',
        type: 'measurement',
        config: { family: 'length', default_unit: 'kg' }
      },
      {
        code: 'a',
        label: 'x',
        type: 'select',
        config: {
          options: [
            { code: 'x', label: 'X' },
            { code: 'x', label: 'Y' }
          ]
        }
      },
      { code: 'a', label: 'x', type: 'price', config: { currencies: ['eur'] } },
      {
        code: 'a',
        label: 'x',
        type: 'text',
        config: {},
        group_ids: ['missing']
      }
    ];
    for (const body of invalid) {
      expect((await create(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('lets only administrators change definitions', async () => {
    expect((await create(colour, member)).status).toBe(403);
    const { id } = await (await create(colour)).json();
    expect((await call('PATCH', `${base}/attributes/${id}`, { label: 'x' }, member)).status).toBe(
      403
    );
    expect(
      (await call('POST', `${base}/attribute-groups`, { code: 'g', label: 'G' }, member)).status
    ).toBe(403);
    expect((await call('GET', `${base}/attributes/${id}`, undefined, member)).status).toBe(200);
  });

  it('rejects a taken code', async () => {
    expect((await create(colour)).status).toBe(201);
    expect((await create(colour)).status).toBe(409);
  });

  it('updates label, group, order and archive state, never code or type', async () => {
    const group = await (
      await call('POST', `${base}/attribute-groups`, {
        code: 'basics',
        label: 'Basics'
      })
    ).json();
    const { id } = await (await create(colour)).json();

    const response = await call('PATCH', `${base}/attributes/${id}`, {
      label: 'Color',
      description: 'Main colour',
      group_ids: [group.id],
      archived: true,
      code: 'other',
      type: 'text'
    });
    expect(await response.json()).toMatchObject({
      code: 'colour',
      type: 'select',
      label: 'Color',
      description: 'Main colour',
      group_ids: [group.id],
      archived: true
    });

    expect(await (await call('GET', `${base}/attributes`)).json()).toEqual([]);
    const all = await (await call('GET', `${base}/attributes?include_archived=true`)).json();
    expect(all).toHaveLength(1);
  });

  it('retires options but never removes them', async () => {
    const { id } = await (await create(colour)).json();
    const options = (...list: unknown[]) => ({ config: { options: list } });

    const retire = await call(
      'PATCH',
      `${base}/attributes/${id}`,
      options(
        { code: 'red', label: 'Red', retired: true },
        { code: 'blue', label: 'Blue' },
        { code: 'green', label: 'Green' }
      )
    );
    expect(retire.status).toBe(200);
    expect(
      (await retire.json()).config.options.map((o: { retired: boolean }) => o.retired)
    ).toEqual([true, false, false]);

    expect(
      (await call('PATCH', `${base}/attributes/${id}`, options({ code: 'blue', label: 'Blue' })))
        .status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/attributes/${id}`, {
          config: { nonsense: true }
        })
      ).status
    ).toBe(400);
  });

  it('keeps the unit family of a measurement', async () => {
    const { id } = await (
      await create({
        code: 'width',
        label: 'Width',
        type: 'measurement',
        config: { family: 'length', default_unit: 'cm' }
      })
    ).json();
    const patch = (config: unknown) => call('PATCH', `${base}/attributes/${id}`, { config });
    expect((await patch({ family: 'length', default_unit: 'm' })).status).toBe(200);
    expect((await patch({ family: 'weight', default_unit: 'kg' })).status).toBe(400);
  });

  it('manages groups, ungrouping attributes when one is deleted', async () => {
    const first = await (
      await call('POST', `${base}/attribute-groups`, { code: 'a', label: 'A' })
    ).json();
    const second = await (
      await call('POST', `${base}/attribute-groups`, { code: 'b', label: 'B' })
    ).json();
    expect([first.sort_order, second.sort_order]).toEqual([0, 1]);
    expect(
      (
        await call('POST', `${base}/attribute-groups`, {
          code: 'a',
          label: 'Again'
        })
      ).status
    ).toBe(409);

    const renamed = await call('PATCH', `${base}/attribute-groups/${first.id}`, {
      label: 'First',
      sort_order: 5
    });
    expect(await renamed.json()).toMatchObject({
      code: 'a',
      label: 'First',
      sort_order: 5
    });

    const { id } = await (await create({ ...colour, group_ids: [first.id] })).json();
    expect((await call('DELETE', `${base}/attribute-groups/${first.id}`)).status).toBe(200);
    expect((await (await call('GET', `${base}/attributes/${id}`)).json()).group_ids).toEqual([]);
    expect((await call('DELETE', `${base}/attribute-groups/${first.id}`)).status).toBe(404);

    const groups = await (await call('GET', `${base}/attribute-groups`)).json();
    expect(groups.map((g: { code: string }) => g.code)).toEqual(['b']);
  });

  it('orders the attributes of a group, leaving the others in place', async () => {
    const group = await (
      await call('POST', `${base}/attribute-groups`, { code: 'a', label: 'A' })
    ).json();
    const ids: Record<string, string> = {};
    for (const code of ['one', 'outside', 'two', 'three']) {
      const created = await create({
        ...colour,
        code,
        group_ids: code === 'outside' ? [] : [group.id]
      });
      ids[code] = (await created.json()).id;
    }
    const path = `${base}/attribute-groups/${group.id}/attribute-order`;
    const reorder = (codes: string[], cookie?: string) =>
      call('PUT', path, { attribute_ids: codes.map(code => ids[code]) }, cookie);
    const codes = async () =>
      (await (await call('GET', `${base}/attributes`)).json()).map((a: { code: string }) => a.code);

    expect((await reorder(['three', 'one', 'two'])).status).toBe(200);
    expect(await codes()).toEqual(['three', 'outside', 'one', 'two']);

    // Missing, repeated and foreign attributes are refused, and change nothing
    expect((await reorder(['one', 'two'])).status).toBe(409);
    expect((await reorder(['one', 'two', 'two'])).status).toBe(409);
    expect((await reorder(['one', 'two', 'three', 'outside'])).status).toBe(409);
    expect((await reorder(['one', 'two', 'three'], member)).status).toBe(403);
    expect(await codes()).toEqual(['three', 'outside', 'one', 'two']);

    await db.attributes.setGroupScope(
      'default',
      group.id,
      { scope_kind: 'plugin', scope_id: 'some-plugin' },
      new Date()
    );
    expect((await reorder(['one', 'two', 'three'])).status).toBe(400);
  });
});

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { createAuthProvider } from '../auth/authProviderRegistry';
import { createJwtTokenService } from '../auth/jwtTokenService';
import { loadServerConfig } from '../config';
import { createTestDatabase } from '../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../db/database';
import { createAdminUser } from '../domain/auth/createAdminUser';
import { fixtureCalls, fixtureExtensionsPlugin } from './fixtureExtensionsPlugin';
import { installPlugins } from './serverPlugin';
import { syncAllWorkspaces } from './syncPlugins';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

installPlugins([fixtureExtensionsPlugin], { ext: { factor: 10 } });

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let ids: Record<string, string>;
let typeId: string;

type Body = Record<string, unknown>;

const call = (method: string, path: string, body?: unknown, as = cookie) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: as },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Body>(response: Response | Promise<Response>) => {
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

const create = async () =>
  (await json<{ id: string }>(call('POST', `${base}/entities`, { entity_type_id: typeId }))).id;

const path = (entity: string, attribute: string) =>
  `${base}/entities/${entity}/values/${ids[attribute]}/*/*/*`;

const set = async (entity: string, attribute: string, value: unknown) =>
  json(call('PUT', path(entity, attribute), { value }));

const candidate = async (entity: string, attribute: string, source: string) =>
  db.values.getCandidate({
    workspace_id: 'default',
    entity_id: entity,
    attribute_id: ids[attribute]!,
    locale: '',
    catalog: '',
    channel: '',
    source
  });

const shown = async (entity: string, attribute: string) => {
  const response = await call('GET', path(entity, attribute));
  return response.ok ? (await json<{ value: unknown }>(response)).value : undefined;
};

beforeEach(async () => {
  fixtureCalls.reset();
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await syncAllWorkspaces(db, [fixtureExtensionsPlugin]);
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  cookie = await login('admin');
  const attributes = await json<{ id: string; code: string }[]>(call('GET', `${base}/attributes`));
  ids = Object.fromEntries(attributes.map(a => [a.code.replace('ext.', ''), a.id]));
  const types = await json<{ id: string; code: string }[]>(call('GET', `${base}/entity-types`));
  typeId = types.find(type => type.code === 'ext.item')!.id;
});

afterEach(() => db.core.close());

it('lists what the plugins add', async () => {
  expect(await json(call('GET', `${base}/extensions`))).toMatchObject([
    {
      code: 'ext',
      rules: [{ code: 'ext.sum' }, { code: 'ext.broken' }],
      connectors: [{ code: 'ext.memory', directions: ['push', 'pull'] }],
      ai_providers: [{ code: 'ext.echo' }]
    }
  ]);
});

describe('a rule', () => {
  it('derives, updates and removes its value', async () => {
    const id = await create();
    await set(id, 'a', 1);
    expect(await candidate(id, 'sum', 'rule:ext.sum')).toBeNull();

    await set(id, 'b', 2);
    expect(await shown(id, 'sum')).toBe(30);
    await set(id, 'b', 3);
    expect(await shown(id, 'sum')).toBe(40);

    await json(call('DELETE', path(id, 'a')));
    expect(await candidate(id, 'sum', 'rule:ext.sum')).toBeNull();
  });

  it('records its value in the version of the write that caused it', async () => {
    const id = await create();
    await set(id, 'a', 1);
    await set(id, 'b', 2);
    const changes = await db.values.listChanges('default', 0, 100);
    const sets = new Map(changes.map(change => [change.entity_id, change.change_set_id]));
    const last = changes.filter(change => change.change_set_id === sets.get(id));
    expect(last.map(change => change.source).toSorted()).toEqual(['rule:ext.sum', 'ui']);
  });

  it('does not override a value set by hand', async () => {
    const id = await create();
    await set(id, 'sum', 7);
    await set(id, 'a', 1);
    await set(id, 'b', 2);
    expect(await shown(id, 'sum')).toBe(7);
    await json(call('DELETE', path(id, 'sum')));
    expect(await shown(id, 'sum')).toBe(30);
  });

  it('is left out by a policy, without failing the write', async () => {
    const sum = (await db.attributes.getAttribute('default', ids['sum']!))!;
    await db.attributes.updateAttribute({ ...sum, sources: ['ui'] });
    const id = await create();
    await set(id, 'a', 1);
    await set(id, 'b', 2);
    expect(await candidate(id, 'sum', 'rule:ext.sum')).toBeNull();
    expect(await shown(id, 'b')).toBe(2);
  });

  it('that fails does not fail the write', async () => {
    const id = await create();
    await set(id, 'fragile', 'x');
    expect(await shown(id, 'fragile')).toBe('x');
  });
});

describe('a rule in a variant tree', () => {
  it('derives each variant from what it inherits and overrides', async () => {
    const size = await json<{ id: string }>(
      call('POST', `${base}/attributes`, {
        code: 'size',
        label: 'Size',
        type: 'text',
        config: {},
        group_ids: []
      })
    );
    const group = await json<{ id: string }>(
      call('POST', `${base}/attribute-groups`, { code: 'axes', label: 'Axes' })
    );
    await json(call('PATCH', `${base}/attributes/${size.id}`, { group_ids: [group.id] }));
    // Families of a plugin's entity type are its own, so this one is an admin's
    const things = (await db.attributes.listGroups('default')).find(g => g.code === 'ext.things')!;
    const type = await json<{ id: string; default_family_id: string }>(
      call('POST', `${base}/entity-types`, {
        code: 'sized',
        label: 'Sized',
        base_group_ids: [things.id, group.id]
      })
    );
    const definition = await json<{ id: string }>(
      call('POST', `${base}/families/${type.default_family_id}/variant-definitions`, {
        code: 'sizes',
        label: 'Sizes',
        levels: [{ axes: [size.id], attributes: [] }]
      })
    );
    const root = await json<{ id: string }>(
      call('POST', `${base}/entities`, {
        entity_type_id: type.id,
        variant_definition_id: definition.id
      })
    );
    const variant = await json<{ id: string }>(
      call('POST', `${base}/entities`, {
        entity_type_id: type.id,
        parent_id: root.id,
        axis_values: { [size.id]: 'S' }
      })
    );

    await set(root.id, 'a', 1);
    await set(root.id, 'b', 2);
    expect(await shown(variant.id, 'sum')).toBe(30);

    // A variant that inherits the inputs holds nothing of its own, so a hand edit above shows
    expect(await candidate(variant.id, 'sum', 'rule:ext.sum')).toBeNull();
    await set(root.id, 'sum', 7);
    expect(await shown(variant.id, 'sum')).toBe(7);

    await set(variant.id, 'b', 3);
    expect(await shown(variant.id, 'sum')).toBe(40);
    expect(await shown(root.id, 'sum')).toBe(7);

    await json(call('DELETE', path(variant.id, 'b')));
    expect(await candidate(variant.id, 'sum', 'rule:ext.sum')).toBeNull();
    expect(await shown(variant.id, 'sum')).toBe(7);
  });
});

describe('a suggestion of an AI provider', () => {
  const suggestions = (entity: string) => `${path(entity, 'note')}/suggestions`;
  const suggest = (entity: string, as = cookie) =>
    call('POST', suggestions(entity), { provider: 'ext.echo' }, as);

  it('does not show until accepted', async () => {
    const id = await create();
    await set(id, 'a', 4);

    expect(await json(suggest(id))).toMatchObject({
      source: 'ai:ext.echo',
      state: 'proposed',
      value: 'A suggestion',
      model: 'echo-1'
    });
    expect(fixtureCalls.requests[0]).toMatchObject({ values: { 'ext.a': 4 } });
    expect(await shown(id, 'note')).toBeUndefined();

    const accepted = await call('POST', `${suggestions(id)}/ext.echo/accept`);
    expect(await json(accepted)).toMatchObject({ state: 'active', model: 'echo-1' });
    expect(await shown(id, 'note')).toBe('A suggestion');

    expect((await call('POST', `${suggestions(id)}/ext.echo/reject`)).status).toBe(409);

    // A new proposal leaves the accepted value as it is until it is accepted too
    fixtureCalls.suggestion = 'Another suggestion';
    expect(await json(suggest(id))).toMatchObject({ state: 'proposed' });
    expect(await shown(id, 'note')).toBe('A suggestion');
    await json(call('POST', `${suggestions(id)}/ext.echo/accept`));
    expect(await shown(id, 'note')).toBe('Another suggestion');
  });

  it('can be rejected', async () => {
    const id = await create();
    await json(suggest(id));
    const rejected = await call('POST', `${suggestions(id)}/ext.echo/reject`);
    expect(await json(rejected)).toMatchObject({ state: 'rejected' });
    expect(await shown(id, 'note')).toBeUndefined();
  });

  it('is refused when the value does not fit, and for what does not exist', async () => {
    const id = await create();
    fixtureCalls.suggestion = 12;
    expect((await suggest(id)).status).toBe(502);
    expect(await candidate(id, 'note', 'ai:ext.echo')).toBeNull();
    expect((await call('POST', suggestions(id), { provider: 'ext.none' })).status).toBe(404);
    expect((await call('POST', `${suggestions(id)}/ext.echo/accept`)).status).toBe(404);
  });

  it('needs the right to edit the value', async () => {
    const now = new Date();
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'viewer',
      email: null,
      display_name: 'viewer',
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
      [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] }],
      now
    );
    const id = await create();
    expect((await suggest(id, await login('viewer'))).status).toBe(403);
    expect(fixtureCalls.requests).toEqual([]);
  });
});

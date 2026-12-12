import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
/** One record in Sweden, one in Norway and one in no catalog. */
let swe: string;
let nor: string;
let loose: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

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

/** A user holding roles, each limited to the catalogs given or, if empty, to none. */
const userWith = async (
  username: string,
  grants: { role: string; catalogs: string[]; locales?: string[] }[]
) => {
  const now = new Date();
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
    grants.map(grant => ({
      role_id: grant.role,
      catalogs: grant.catalogs,
      locales: grant.locales ?? [],
      attribute_groups: []
    })),
    now
  );
  return { id: user.id, cookie: await login(username) };
};

const make = async (catalog_codes: string[]) => {
  const response = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

const ids = (items: { id: string }[]) => items.map(item => item.id).sort();

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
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
  admin = await login('admin');
  const type = await call('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product'
  });
  typeId = ((await type.json()) as { id: string }).id;
  for (const code of ['sweden', 'norway']) {
    await call('POST', `${base}/catalogs`, { code, label: code });
  }
  swe = await make(['sweden']);
  nor = await make(['norway']);
  loose = await make([]);
});

afterEach(() => db.core.close());

describe('a user limited to a catalog', () => {
  it('sees only the records in it, in lists, searches and by id', async () => {
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);

    const listed = await call(
      'GET',
      `${base}/entities?entity_type_id=${typeId}`,
      undefined,
      cookie
    );
    expect(ids((await listed.json()) as { id: string }[])).toEqual([swe]);

    const search = (await (
      await call('GET', `${base}/entities/search?entity_type_id=${typeId}`, undefined, cookie)
    ).json()) as { total: number; items: { entity: { id: string } }[] };
    expect(search.items.map(item => item.entity.id)).toEqual([swe]);
    expect(search.total).toBe(1);

    expect((await call('GET', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(200);
    // Out of reach reads as missing, so ids cannot be probed
    expect((await call('GET', `${base}/entities/${nor}`, undefined, cookie)).status).toBe(404);
    expect((await call('GET', `${base}/entities/${loose}`, undefined, cookie)).status).toBe(404);
    expect((await call('GET', `${base}/entities/${randomUUID()}`, undefined, cookie)).status).toBe(
      404
    );

    // Someone with the same role for the whole workspace sees all of them
    const all = await userWith('all', [{ role: 'editor', catalogs: [] }]);
    const everything = await call(
      'GET',
      `${base}/entities?entity_type_id=${typeId}`,
      undefined,
      all.cookie
    );
    expect(ids((await everything.json()) as { id: string }[])).toEqual([swe, nor, loose].sort());
  });

  it('follows the root for variants', async () => {
    const root = (await db.entities.getEntity('default', swe))!;
    const variant = randomUUID();
    await db.entities.createEntity({
      ...root,
      id: variant,
      parent_id: swe,
      axis_key: 'red'
    });
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    expect((await call('GET', `${base}/entities/${variant}`, undefined, cookie)).status).toBe(200);
    const other = await userWith('no', [{ role: 'editor', catalogs: ['norway'] }]);
    expect((await call('GET', `${base}/entities/${variant}`, undefined, other.cookie)).status).toBe(
      404
    );
  });

  it('edits records in the catalog and nothing else', async () => {
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const patch = (id: string) =>
      call('PATCH', `${base}/entities/${id}`, { status: 'active' }, cookie);
    expect((await patch(swe)).status).toBe(200);
    expect((await patch(nor)).status).toBe(404);
    expect((await call('DELETE', `${base}/entities/${nor}`, undefined, cookie)).status).toBe(404);
    expect((await call('DELETE', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(200);
  });

  it('is refused with 403 where it can see a record but not change it', async () => {
    const { cookie } = await userWith('reader', [{ role: 'viewer', catalogs: ['sweden'] }]);
    expect((await call('GET', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(200);
    const response = await call('PATCH', `${base}/entities/${swe}`, { status: 'active' }, cookie);
    expect(response.status).toBe(403);
  });

  it('adds new records to its own catalogs only', async () => {
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const create = (catalog_codes?: string[]) =>
      call('POST', `${base}/entities`, { entity_type_id: typeId, catalog_codes }, cookie);
    expect((await create()).status).toBe(403);
    expect((await create([])).status).toBe(403);
    expect((await create(['norway'])).status).toBe(403);
    expect((await create(['sweden', 'norway'])).status).toBe(403);
    expect((await create(['sweden'])).status).toBe(201);
  });

  it('cannot move records between catalogs outside its reach', async () => {
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const add = (id: string, catalog_code: string) =>
      call('POST', `${base}/entities/${id}/catalogs`, { catalog_code }, cookie);
    expect((await add(swe, 'norway')).status).toBe(403);
    expect((await add(nor, 'sweden')).status).toBe(404);
    const remove = await call(
      'DELETE',
      `${base}/entities/${swe}/catalogs/sweden`,
      undefined,
      cookie
    );
    expect(remove.status).toBe(200);
  });

  it('has no say over the workspace beyond records', async () => {
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const type = await call('POST', `${base}/entity-types`, { code: 'x', label: 'X' }, cookie);
    expect(type.status).toBe(403);
    expect((await call('GET', `${base}/members`, undefined, cookie)).status).toBe(403);
    // The schema and reference data can be read, which the forms need
    expect((await call('GET', `${base}/entity-types`, undefined, cookie)).status).toBe(200);
    expect((await call('GET', `${base}/catalogs`, undefined, cookie)).status).toBe(200);
  });

  it('gets a restricted stub for a related record out of reach', async () => {
    await call('POST', `${base}/relation-types`, {
      code: 'goes_with',
      label: 'Goes with'
    });
    const created = await call('POST', `${base}/relations`, {
      type_code: 'goes_with',
      source_id: swe,
      target_id: nor
    });
    expect(created.status).toBe(201);
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const listed = (await (
      await call('GET', `${base}/entities/${swe}/relations`, undefined, cookie)
    ).json()) as {
      other_id: string;
      restricted: boolean;
      other: unknown;
      other_title: string;
    }[];
    expect(listed).toEqual([
      expect.objectContaining({
        other_id: nor,
        restricted: true,
        other: null,
        other_title: ''
      })
    ]);
    // Seen by someone who can see both ends, it is plain
    const full = (await (await call('GET', `${base}/entities/${swe}/relations`)).json()) as {
      restricted: boolean;
      other: { id: string };
    }[];
    expect(full[0]).toMatchObject({ restricted: false, other: { id: nor } });
    // And it cannot be made or changed from the part it can reach
    const attempt = await call(
      'POST',
      `${base}/relations`,
      { type_code: 'goes_with', source_id: swe, target_id: loose },
      cookie
    );
    expect(attempt.status).toBe(404);
  });

  it('cannot look up what is out of reach by identifier, category or catalog', async () => {
    await call('POST', `${base}/entities/${nor}/identifiers`, {
      system: 'erp',
      identifier: '1'
    });
    const { cookie } = await userWith('sv', [{ role: 'editor', catalogs: ['sweden'] }]);
    const lookup = await call('GET', `${base}/identifiers/erp/1`, undefined, cookie);
    expect(lookup.status).toBe(404);
    const inNorway = (await (
      await call('GET', `${base}/catalogs/norway/entities`, undefined, cookie)
    ).json()) as { id: string }[];
    expect(inNorway).toEqual([]);
    const inSweden = (await (
      await call('GET', `${base}/catalogs/sweden/entities`, undefined, cookie)
    ).json()) as { id: string }[];
    expect(ids(inSweden)).toEqual([swe]);
  });

  it('applies the channel assortment and record access to an export', async () => {
    const shared = await make(['sweden', 'norway']);
    const channel = await call('POST', `${base}/channels`, {
      code: 'web',
      label: 'Web',
      catalog_code: 'sweden'
    });
    expect(channel.status).toBe(201);
    const workspaceAdmin = await userWith('workspace-admin', [
      { role: 'workspace_admin', catalogs: [] }
    ]);
    const norwayReader = await userWith('norway-reader', [
      { role: 'viewer', catalogs: ['norway'] }
    ]);
    const exportedIds = async (cookie: string) => {
      const response = await call('GET', `${base}/channels/web/export`, undefined, cookie);
      expect(response.status).toBe(200);
      const exported = (await response.json()) as { entity_id: string }[];
      return exported.map(entry => entry.entity_id).sort();
    };

    expect(await exportedIds(workspaceAdmin.cookie)).toEqual([swe, shared].sort());
    expect(await exportedIds(norwayReader.cookie)).toEqual([shared]);

    const update = await call('PATCH', `${base}/channels/web`, { catalog_code: null });
    expect(update.status).toBe(200);
    expect(await exportedIds(workspaceAdmin.cookie)).toEqual([swe, nor, loose, shared].sort());
    expect(await exportedIds(norwayReader.cookie)).toEqual([nor, shared].sort());
  });
});

describe('a user with the role for the whole workspace and another for a catalog', () => {
  it('has the reach of both', async () => {
    const { cookie } = await userWith('mixed', [
      { role: 'viewer', catalogs: [] },
      { role: 'editor', catalogs: ['sweden'] }
    ]);
    const patch = (id: string) =>
      call('PATCH', `${base}/entities/${id}`, { status: 'active' }, cookie);
    expect((await call('GET', `${base}/entities/${nor}`, undefined, cookie)).status).toBe(200);
    expect((await patch(swe)).status).toBe(200);
    expect((await patch(nor)).status).toBe(403);
  });
});

describe('giving members catalog limited roles', () => {
  const set = (userId: string, body: Record<string, unknown>) =>
    call('PUT', `${base}/members/${userId}`, body);

  it('stores and reports them', async () => {
    const { id } = await userWith('sv', [{ role: 'viewer', catalogs: [] }]);
    const response = await set(id, {
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', catalogs: ['sweden'] }]
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', catalogs: ['sweden'] }]
    });
  });

  it('refuses a role held both ways, or none, or an unknown catalog', async () => {
    const { id } = await userWith('sv', [{ role: 'viewer', catalogs: [] }]);
    expect(
      (
        await set(id, {
          roles: ['editor'],
          scoped_roles: [{ role: 'editor', catalogs: ['sweden'] }]
        })
      ).status
    ).toBe(400);
    expect((await set(id, { roles: [], scoped_roles: [] })).status).toBe(400);
    expect(
      (
        await set(id, {
          scoped_roles: [{ role: 'editor', catalogs: ['atlantis'] }]
        })
      ).status
    ).toBe(400);
  });

  it('refuses to limit a role that is about more than records', async () => {
    const { id } = await userWith('sv', [{ role: 'viewer', catalogs: [] }]);
    const response = await set(id, {
      scoped_roles: [{ role: 'workspace_admin', catalogs: ['sweden'] }]
    });
    expect(response.status).toBe(400);
  });

  it('refuses to make a role unlimitable while it is held limited', async () => {
    const created = await call('POST', `${base}/roles`, {
      label: 'Swedish writer',
      capabilities: ['workspace.view', 'data.view', 'data.edit']
    });
    const role = ((await created.json()) as { id: string }).id;
    const { id } = await userWith('sv', [{ role, catalogs: ['sweden'] }]);
    expect(id).toBeTruthy();
    const response = await call('PATCH', `${base}/roles/${role}`, {
      capabilities: ['workspace.view', 'data.view', 'data.edit', 'schema.edit']
    });
    expect(response.status).toBe(409);
  });
});

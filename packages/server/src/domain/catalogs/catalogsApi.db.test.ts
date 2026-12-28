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

describe('catalogs', () => {
  it('creates, lists, updates and deletes a catalog', async () => {
    const created = await createCatalog({ code: 'sweden', label: 'Sweden' });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      workspace: 'default',
      code: 'sweden'
    });

    const listed = await call('GET', base, undefined, member);
    expect(((await listed.json()) as unknown[]).length).toBe(1);

    const updated = await call('PATCH', `${base}/sweden`, { label: 'Sverige' });
    expect(await updated.json()).toMatchObject({
      code: 'sweden',
      label: 'Sverige'
    });
    const kept = await call('PATCH', `${base}/sweden`, {});
    expect(await kept.json()).toMatchObject({ label: 'Sverige' });

    expect((await call('DELETE', `${base}/sweden`)).status).toBe(200);
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(404);
    expect((await call('PATCH', `${base}/sweden`, { label: 'x' })).status).toBe(404);
  });

  it('lets only users who can edit the schema make changes', async () => {
    expect((await createCatalog({ code: 'sweden' }, member)).status).toBe(403);
    await createCatalog({ code: 'sweden' });
    expect((await call('PATCH', `${base}/sweden`, { label: 'x' }, member)).status).toBe(403);
    expect((await call('DELETE', `${base}/sweden`, undefined, member)).status).toBe(403);
  });

  it('rejects a duplicate code and a bad code', async () => {
    await createCatalog({ code: 'sweden' });
    expect((await createCatalog({ code: 'sweden' })).status).toBe(409);
    expect((await createCatalog({ code: 'Not Valid' })).status).toBe(400);
  });

  it('links channels to a catalog and keeps one that is in use', async () => {
    await createCatalog({ code: 'sweden' });
    const channels = '/workspaces/default/channels';

    const created = await call('POST', channels, {
      code: 'web',
      label: 'Web',
      catalog_code: 'sweden'
    });
    expect(await created.json()).toMatchObject({ catalog_code: 'sweden' });
    const without = await call('POST', channels, {
      code: 'print',
      label: 'Print'
    });
    expect(await without.json()).toMatchObject({ catalog_code: null });

    const unknown = await call('POST', channels, {
      code: 'app',
      label: 'App',
      catalog_code: 'missing'
    });
    expect(unknown.status).toBe(400);
    const badUpdate = await call('PATCH', `${channels}/print`, {
      catalog_code: 'missing'
    });
    expect(badUpdate.status).toBe(400);

    // Fields left out are kept, and null moves the channel out of the catalog
    const kept = await call('PATCH', `${channels}/web`, { label: 'Web shop' });
    expect(await kept.json()).toMatchObject({ catalog_code: 'sweden' });

    expect((await call('DELETE', `${base}/sweden`)).status).toBe(409);
    const cleared = await call('PATCH', `${channels}/web`, {
      catalog_code: null
    });
    expect(await cleared.json()).toMatchObject({ catalog_code: null });
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(200);
  });
});

describe('assortment', () => {
  const entityBase = '/workspaces/default/entities';
  let entityTypeId: string;

  const makeEntity = async (body: Record<string, unknown> = {}) => {
    const response = await call('POST', entityBase, {
      entity_type_id: entityTypeId,
      ...body
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };

  beforeEach(async () => {
    const type = await call('POST', '/workspaces/default/entity-types', {
      code: 'product',
      label: 'Product'
    });
    expect(type.status).toBe(201);
    entityTypeId = ((await type.json()) as { id: string }).id;
    await createCatalog({ code: 'sweden' });
    await createCatalog({ code: 'norway' });
  });

  it('adds, lists and removes a record, and filters by catalog', async () => {
    const id = await makeEntity();
    const other = await makeEntity();

    const added = await call('POST', `${entityBase}/${id}/catalogs`, {
      catalog_code: 'sweden'
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ code: 'sweden' });
    // Adding again changes nothing
    expect(
      (
        await call('POST', `${entityBase}/${id}/catalogs`, {
          catalog_code: 'sweden'
        })
      ).status
    ).toBe(200);

    const listed = (await (await call('GET', `${entityBase}/${id}/catalogs`)).json()) as {
      code: string;
    }[];
    expect(listed.map(c => c.code)).toEqual(['sweden']);

    const search = (await (
      await call('GET', `${entityBase}/search?entity_type_id=${entityTypeId}&catalog=sweden`)
    ).json()) as { total: number; items: { entity: { id: string } }[] };
    expect(search.items.map(item => item.entity.id)).toEqual([id]);
    expect(search.total).toBe(1);
    expect(other).not.toBe(id);

    const inCatalog = (await (await call('GET', `${base}/sweden/entities`)).json()) as {
      id: string;
    }[];
    expect(inCatalog.map(entity => entity.id)).toEqual([id]);

    expect((await call('DELETE', `${entityBase}/${id}/catalogs/sweden`)).status).toBe(200);
    expect((await call('DELETE', `${entityBase}/${id}/catalogs/sweden`)).status).toBe(404);
  });

  it('inherits memberships, overrides them, and rolls up included variants', async () => {
    const root = await makeEntity({ catalog_codes: ['sweden'] });
    const rootEntity = (await db.entities.getEntity('default', root))!;
    const variant = randomUUID();
    await db.entities.createEntity({
      ...rootEntity,
      id: variant,
      parent_id: root,
      axis_key: 'red',
      created_at: new Date(),
      updated_at: new Date()
    });

    const listed = (await (await call('GET', `${entityBase}/${variant}/catalogs`)).json()) as {
      code: string;
    }[];
    expect(listed.map(c => c.code)).toEqual(['sweden']);
    const added = await call('POST', `${entityBase}/${variant}/catalogs`, {
      catalog_code: 'norway'
    });
    expect(added.status).toBe(200);
    expect((await call('DELETE', `${entityBase}/${variant}/catalogs/sweden`)).status).toBe(200);
    const memberships = async (id: string) =>
      (
        (await (await call('GET', `${entityBase}/${id}/catalogs`)).json()) as { code: string }[]
      ).map(c => c.code);
    expect(await memberships(variant)).toEqual(['norway']);
    expect(await memberships(root)).toEqual(['norway']);
    expect(
      (await call('PUT', `${entityBase}/${variant}/catalogs/sweden`, { mode: 'inherit' })).status
    ).toBe(200);
    expect(await memberships(variant)).toEqual(['norway', 'sweden']);
    expect(await memberships(root)).toEqual(['norway', 'sweden']);
  });

  it('keeps explicit overrides during concurrent parent changes and restores exclusion history', async () => {
    const root = await makeEntity();
    const original = (await db.entities.getEntity('default', root))!;
    const variant = randomUUID();
    await db.entities.createEntity({ ...original, id: variant, parent_id: root });
    const path = `${entityBase}/${variant}/catalogs/sweden`;
    const [parent, child] = await Promise.all([
      call('POST', `${entityBase}/${root}/catalogs`, { catalog_code: 'sweden' }),
      call('PUT', path, { mode: 'exclude' })
    ]);
    expect(parent.status).toBe(200);
    expect(child.status).toBe(200);
    expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual([]);
    const historyPath = `${entityBase}/${variant}/history`;
    const history = await call('GET', historyPath);
    expect(history.status).toBe(200);
    const sequence = ((await history.json()) as { items: { sequence: number }[] }).items[0]!
      .sequence;
    expect((await call('PUT', path, { mode: 'include' })).status).toBe(200);
    expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual([root, variant].sort());
    expect((await call('POST', `${historyPath}/${sequence}/restore`)).status).toBe(200);
    expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual([]);
    expect(await db.catalogs.listOverrides('default', [variant])).toEqual([
      { entity_id: variant, catalog_code: 'sweden', included: false, by_rule: false }
    ]);
    await expect(
      db.core.transaction(async tx => {
        await tx.catalogs.setOverride('default', variant, 'sweden', true);
        throw new Error('rollback');
      })
    ).rejects.toThrow('rollback');
    expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual([]);
  });

  it('limits tree reads, catalog-scoped edits and channel exports to included variants', async () => {
    const root = await makeEntity({ catalog_codes: ['sweden'] });
    const original = (await db.entities.getEntity('default', root))!;
    const child = async () => {
      const id = randomUUID();
      await db.entities.createEntity({ ...original, id, parent_id: root });
      return id;
    };
    const excluded = await child();
    const included = await child();
    expect((await call('DELETE', `${entityBase}/${excluded}/catalogs/sweden`)).status).toBe(200);
    await db.workspaces.setMemberGrants(
      'default',
      memberId,
      [{ role_id: 'editor', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      new Date()
    );
    const tree = await call('GET', `${entityBase}/${root}/tree`, undefined, member);
    expect(tree.status).toBe(200);
    expect(((await tree.json()) as { items: { id: string }[] }).items.map(item => item.id)).toEqual(
      [root, included]
    );
    expect((await call('GET', `${entityBase}/${excluded}`, undefined, member)).status).toBe(404);
    expect(
      (await call('POST', `${entityBase}/${excluded}/catalogs`, { catalog_code: 'sweden' }, member))
        .status
    ).toBe(404);
    expect(
      (await call('POST', `${entityBase}/${included}/catalogs`, { catalog_code: 'norway' }, member))
        .status
    ).toBe(403);
    const channels = '/workspaces/default/channels';
    expect(
      (
        await call('POST', channels, {
          code: 'shop',
          label: 'Shop',
          catalog_code: 'sweden',
          syndication_level: 1
        })
      ).status
    ).toBe(201);
    const exported = await call('GET', `${channels}/shop/export`);
    expect(exported.status).toBe(200);
    expect(((await exported.json()) as { entity_id: string }[]).map(row => row.entity_id)).toEqual([
      included
    ]);
  });

  it('counts the records of each catalog that the caller can view', async () => {
    await makeEntity({ catalog_codes: ['sweden'] });
    await makeEntity({ catalog_codes: ['sweden', 'norway'] });
    await makeEntity();
    const sizes = async (cookie?: string) => {
      const response = await call(
        'GET',
        '/workspaces/default/catalog-sizes',
        undefined,
        cookie ?? admin
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await sizes()).toEqual({
      records: 3,
      catalogs: [
        { catalog: 'norway', records: 1 },
        { catalog: 'sweden', records: 2 }
      ]
    });
    await db.workspaces.setMemberGrants(
      'default',
      memberId,
      [{ role_id: 'viewer', catalogs: ['norway'], locales: [], attribute_groups: [] }],
      new Date()
    );
    expect(await sizes(member)).toEqual({
      records: 1,
      catalogs: [
        { catalog: 'norway', records: 1 },
        { catalog: 'sweden', records: 1 }
      ]
    });
  });

  it('creates a record straight into catalogs, or not at all', async () => {
    const id = await makeEntity({
      catalog_codes: ['sweden', 'norway', 'sweden']
    });
    const listed = (await (await call('GET', `${entityBase}/${id}/catalogs`)).json()) as {
      code: string;
    }[];
    expect(listed.map(c => c.code)).toEqual(['norway', 'sweden']);

    const rejected = await call('POST', entityBase, {
      entity_type_id: entityTypeId,
      catalog_codes: ['finland']
    });
    expect(rejected.status).toBe(400);
  });

  it('refuses to delete a catalog that has records, until they are removed', async () => {
    const id = await makeEntity({ catalog_codes: ['sweden'] });
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(409);
    await call('DELETE', `${entityBase}/${id}/catalogs/sweden`);
    expect((await call('DELETE', `${base}/sweden`)).status).toBe(200);
  });

  it('lets only users who can edit data change the assortment', async () => {
    const id = await makeEntity();
    const denied = await call(
      'POST',
      `${entityBase}/${id}/catalogs`,
      { catalog_code: 'sweden' },
      member
    );
    expect(denied.status).toBe(403);
    expect((await call('GET', `${entityBase}/${id}/catalogs`, undefined, member)).status).toBe(200);
  });

  it('writes assortment changes to the audit log', async () => {
    const id = await makeEntity({ catalog_codes: ['sweden'] });
    await call('POST', `${entityBase}/${id}/catalogs`, {
      catalog_code: 'norway'
    });
    await call('DELETE', `${entityBase}/${id}/catalogs/sweden`);

    const response = await call(
      'GET',
      `${entityBase.replace('/entities', '')}/audit?target_id=${id}`
    );
    const { items } = (await response.json()) as {
      items: {
        action: string;
        old_value: { catalog_codes?: string[] } | null;
        new_value: { catalog_codes?: string[] } | null;
      }[];
    };
    const [removed, added, created] = items;
    expect(created?.new_value?.catalog_codes).toEqual(['sweden']);
    expect(added?.old_value?.catalog_codes).toEqual(['sweden']);
    expect(added?.new_value?.catalog_codes).toEqual(['norway', 'sweden']);
    expect(removed?.new_value?.catalog_codes).toEqual(['norway']);
  });
});

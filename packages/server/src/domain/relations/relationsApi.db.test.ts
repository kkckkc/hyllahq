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
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;
let typeId: string;
let familyId: string;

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

const createEntityType = async (code: string) => {
  const id = randomUUID();
  await db.entities.createEntityType({
    id,
    workspace_id: 'default',
    code,
    label: code,
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: randomUUID(),
    workspace_id: 'default',
    entity_type_id: id,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  return id;
};

const createEntity = async (entityTypeId = typeId) => {
  const family = await db.entities.getDefaultFamily('default', entityTypeId);
  const id = randomUUID();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: entityTypeId,
    family_id: (family ?? { id: familyId }).id,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  return id;
};

const createType = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', `${base}/relation-types`, { label: body['code'], ...body }, cookie);

const createRelation = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', `${base}/relations`, body, cookie);

const kitFields = [
  {
    key: 'quantity',
    label: 'Quantity',
    kind: 'integer',
    required: true,
    min: 1
  }
];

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
  typeId = await createEntityType('product');
  familyId = (await db.entities.getDefaultFamily('default', typeId))?.id ?? '';
});

afterEach(() => db.core.close());

describe('relation types', () => {
  it('creates, lists, updates and deletes a type', async () => {
    const created = await createType({
      code: 'accessory',
      source_label: 'Accessories'
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      code: 'accessory',
      source_label: 'Accessories',
      target_label: 'accessory',
      fields: [],
      acyclic: false
    });

    const listed = await call('GET', `${base}/relation-types`, undefined, member);
    expect(((await listed.json()) as unknown[]).length).toBe(1);

    const updated = await call('PATCH', `${base}/relation-types/accessory`, {
      label: 'Accessory'
    });
    expect(await updated.json()).toMatchObject({ label: 'Accessory' });

    expect((await call('DELETE', `${base}/relation-types/accessory`)).status).toBe(200);
    expect((await call('DELETE', `${base}/relation-types/accessory`)).status).toBe(404);
  });

  it('is administrator-only for changes', async () => {
    expect((await createType({ code: 'accessory' }, member)).status).toBe(403);
    await createType({ code: 'accessory' });
    expect(
      (await call('PATCH', `${base}/relation-types/accessory`, { label: 'x' }, member)).status
    ).toBe(403);
    expect(
      (await call('DELETE', `${base}/relation-types/accessory`, undefined, member)).status
    ).toBe(403);
  });

  it('rejects a taken code, duplicate field keys and unknown entity types', async () => {
    await createType({ code: 'accessory' });
    expect((await createType({ code: 'accessory' })).status).toBe(409);
    const field = { key: 'a', label: 'A', kind: 'text' };
    expect((await createType({ code: 'dup', fields: [field, field] })).status).toBe(400);
    expect((await createType({ code: 'bad', source_entity_types: ['nope'] })).status).toBe(400);
  });

  it('changes the structure as far as existing relations fit it', async () => {
    const brand = await createEntityType('brand');
    await createType({ code: 'kit', fields: kitFields });
    const [a, b] = [await createEntity(), await createEntity(brand)];
    const created = await createRelation({
      type_code: 'kit',
      source_id: a,
      target_id: b,
      data: { quantity: 2 }
    });
    const { id } = (await created.json()) as { id: string };
    const patch = (body: unknown) => call('PATCH', `${base}/relation-types/kit`, body);

    const refused = await patch({
      label: 'Changed',
      target_entity_types: ['product'],
      fields: [{ ...kitFields[0], min: 3 }]
    });
    expect(refused.status).toBe(409);
    const { message } = (await refused.json()) as { message: string };
    expect(message).toContain("1 relation has a target of type 'brand'");
    expect(message).toContain("1 relation has a value for 'Quantity' that would not be allowed");
    expect(await db.relations.getType('default', 'kit')).toMatchObject({ label: 'kit' });

    const allowed = {
      source_entity_types: ['product'],
      target_entity_types: ['brand'],
      fields: [
        { ...kitFields[0], label: 'Pieces' },
        { key: 'note', label: 'Note', kind: 'text', required: false }
      ],
      unique_endpoint_pair: true,
      acyclic: true
    };
    const changed = await patch(allowed);
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject(allowed);
    // New relations follow the new structure, and the old one is as it was
    expect(
      (
        await createRelation({
          type_code: 'kit',
          source_id: b,
          target_id: a,
          data: { quantity: 1 }
        })
      ).status
    ).toBe(400);
    expect((await db.relations.getRelation('default', id))?.data).toEqual({ quantity: 2 });

    expect((await patch({ source_entity_types: ['nope'] })).status).toBe(400);
    expect((await patch({ fields: [kitFields[0], kitFields[0]] })).status).toBe(400);
  });

  it('does not delete a type that has relations', async () => {
    await createType({ code: 'accessory' });
    await createRelation({
      type_code: 'accessory',
      source_id: await createEntity(),
      target_id: await createEntity()
    });
    expect((await call('DELETE', `${base}/relation-types/accessory`)).status).toBe(409);
  });
});

describe('relations', () => {
  it('creates a relation and lists it from both ends', async () => {
    await createType({ code: 'accessory' });
    const [a, b] = [await createEntity(), await createEntity()];
    const created = await createRelation({
      type_code: 'accessory',
      source_id: a,
      target_id: b
    });
    expect(created.status).toBe(201);
    const relation = (await created.json()) as { id: string };

    const fromA = (await (
      await call('GET', `${base}/entities/${a}/relations`, undefined, member)
    ).json()) as {
      direction: string;
      other: { id: string };
      relation: { id: string };
    }[];
    expect(fromA).toHaveLength(1);
    expect(fromA[0]).toMatchObject({
      direction: 'outgoing',
      other: { id: b },
      other_title: b
    });
    expect(fromA[0]?.relation.id).toBe(relation.id);

    const fromB = (await (await call('GET', `${base}/entities/${b}/relations`)).json()) as {
      direction: string;
      other: { id: string };
    }[];
    expect(fromB[0]).toMatchObject({ direction: 'incoming', other: { id: a } });
  });

  it('is administrator-only for changes', async () => {
    await createType({ code: 'accessory' });
    const [a, b] = [await createEntity(), await createEntity()];
    expect(
      (await createRelation({ type_code: 'accessory', source_id: a, target_id: b }, member)).status
    ).toBe(403);
  });

  it('returns 404 for an unknown type, relation or entity', async () => {
    const a = await createEntity();
    expect((await createRelation({ type_code: 'nope', source_id: a, target_id: a })).status).toBe(
      404
    );
    expect((await call('DELETE', `${base}/relations/${randomUUID()}`)).status).toBe(404);
    expect((await call('GET', `${base}/entities/${randomUUID()}/relations`)).status).toBe(404);
  });

  it('rejects self-relations and unknown ends', async () => {
    await createType({ code: 'accessory' });
    const a = await createEntity();
    expect(
      (
        await createRelation({
          type_code: 'accessory',
          source_id: a,
          target_id: a
        })
      ).status
    ).toBe(400);
    expect(
      (
        await createRelation({
          type_code: 'accessory',
          source_id: a,
          target_id: randomUUID()
        })
      ).status
    ).toBe(400);
  });

  it('enforces the allowed entity types at each end', async () => {
    const brandType = await createEntityType('brand');
    await createType({
      code: 'made_by',
      source_entity_types: ['product'],
      target_entity_types: ['brand']
    });
    const [product, brand] = [await createEntity(), await createEntity(brandType)];
    expect(
      (
        await createRelation({
          type_code: 'made_by',
          source_id: product,
          target_id: brand
        })
      ).status
    ).toBe(201);
    expect(
      (
        await createRelation({
          type_code: 'made_by',
          source_id: brand,
          target_id: product
        })
      ).status
    ).toBe(400);
  });

  it('validates the data against the fields of the type', async () => {
    await createType({ code: 'kit', fields: kitFields });
    const [kit, part] = [await createEntity(), await createEntity()];
    const body = { type_code: 'kit', source_id: kit, target_id: part };
    expect((await createRelation(body)).status).toBe(400);
    expect((await createRelation({ ...body, data: { quantity: 0 } })).status).toBe(400);
    expect((await createRelation({ ...body, data: { quantity: 1.5 } })).status).toBe(400);
    expect((await createRelation({ ...body, data: { quantity: 2, extra: 1 } })).status).toBe(400);
    const created = await createRelation({ ...body, data: { quantity: 2 } });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ data: { quantity: 2 } });
  });

  it('updates the data and order of a relation', async () => {
    await createType({ code: 'kit', fields: kitFields });
    const [kit, part] = [await createEntity(), await createEntity()];
    const { id } = (await (
      await createRelation({
        type_code: 'kit',
        source_id: kit,
        target_id: part,
        data: { quantity: 1 }
      })
    ).json()) as { id: string };

    const updated = await call('PATCH', `${base}/relations/${id}`, {
      data: { quantity: 4 },
      sort_order: 2
    });
    expect(await updated.json()).toMatchObject({
      data: { quantity: 4 },
      sort_order: 2
    });
    expect((await call('PATCH', `${base}/relations/${id}`, { data: {} })).status).toBe(400);
    expect((await call('DELETE', `${base}/relations/${id}`)).status).toBe(200);
  });

  it('allows only one relation per pair for a unique pair type', async () => {
    await createType({ code: 'replacement', unique_endpoint_pair: true });
    const [a, b] = [await createEntity(), await createEntity()];
    const body = { type_code: 'replacement', source_id: a, target_id: b };
    expect((await createRelation(body)).status).toBe(201);
    expect((await createRelation(body)).status).toBe(409);
    expect(
      (
        await createRelation({
          type_code: 'replacement',
          source_id: b,
          target_id: a
        })
      ).status
    ).toBe(201);
  });

  it('rejects cycles for an acyclic type', async () => {
    await createType({ code: 'bundle', acyclic: true });
    const [a, b, c] = [await createEntity(), await createEntity(), await createEntity()];
    const link = (source_id: string, target_id: string) =>
      createRelation({ type_code: 'bundle', source_id, target_id });
    expect((await link(a, b)).status).toBe(201);
    expect((await link(b, c)).status).toBe(201);
    expect((await link(c, a)).status).toBe(400);
    expect((await link(b, a)).status).toBe(400);
    expect((await link(a, c)).status).toBe(201);
  });

  it('allows cycles for a type that is not acyclic', async () => {
    await createType({ code: 'cross_sell' });
    const [a, b] = [await createEntity(), await createEntity()];
    expect(
      (
        await createRelation({
          type_code: 'cross_sell',
          source_id: a,
          target_id: b
        })
      ).status
    ).toBe(201);
    expect(
      (
        await createRelation({
          type_code: 'cross_sell',
          source_id: b,
          target_id: a
        })
      ).status
    ).toBe(201);
  });
});

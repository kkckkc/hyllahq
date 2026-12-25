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

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

// biome-ignore lint/suspicious/noExplicitAny: test responses are read loosely
type Json = Record<string, any>;

const call = async (method: string, path: string, body?: unknown) => {
  const response = await app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as Json
  };
};

const create = async (path: string, body: Record<string, unknown>) => {
  const { status, body: created } = await call('POST', `${base}${path}`, body);
  expect(status, JSON.stringify(created)).toBe(201);
  return created;
};

const attribute = (code: string, extra: Record<string, unknown> = {}) =>
  create('/attributes', {
    code,
    label: code,
    type: 'text',
    config: {},
    ...extra
  });
const group = (code: string, extra: Record<string, unknown> = {}) =>
  create('/attribute-groups', { code, label: code, ...extra });

beforeEach(async () => {
  db = await createTestDatabase();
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
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
  const now = new Date();
  for (const code of ['web', 'amazon']) {
    await db.locales.createChannel({
      workspace_id: 'default',
      code,
      label: code,
      locale_codes: [],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      templates: [],
      created_at: now
    });
  }
});

afterEach(() => db.core.close());

describe('effective attributes', () => {
  it('combines base and family groups and de-duplicates shared attributes', async () => {
    const name = await attribute('name');
    const title = await attribute('title');
    const baseGroup = await group('base', {});
    const seo = await group('seo', {});
    await call('PATCH', `${base}/attributes/${name.id}`, {
      group_ids: [baseGroup.id, seo.id]
    });
    await call('PATCH', `${base}/attributes/${title.id}`, {
      group_ids: [seo.id]
    });

    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [baseGroup.id]
    });
    const family = await create(`/entity-types/${type.id}/families`, {
      code: 'apparel',
      label: 'Apparel',
      group_ids: [seo.id]
    });

    const effective = await call('GET', `${base}/families/${family.id}/effective`);
    expect(effective.body['attribute_ids'].toSorted()).toEqual([name.id, title.id].toSorted());
    // The default family only has the base groups
    const fallback = await call('GET', `${base}/families/${type.default_family_id}/effective`);
    expect(fallback.body['attribute_ids']).toEqual([name.id]);
  });

  it('lists the groups in the order of the type, then those of the family', async () => {
    const [a, b, c] = [await group('a'), await group('b'), await group('c')];
    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [a.id, b.id]
    });
    const family = await create(`/entity-types/${type.id}/families`, {
      code: 'apparel',
      label: 'Apparel',
      group_ids: [c.id, a.id]
    });
    const groupsOf = async () =>
      (await call('GET', `${base}/families/${family.id}/effective`)).body['group_ids'];
    expect(await groupsOf()).toEqual([a.id, b.id, c.id]);

    const reordered = await call('PATCH', `${base}/entity-types/${type.id}`, {
      base_group_ids: [b.id, a.id]
    });
    expect(reordered.body['base_group_ids']).toEqual([b.id, a.id]);
    expect(await groupsOf()).toEqual([b.id, a.id, c.id]);
  });
});

describe('requirements', () => {
  const setup = async () => {
    const name = await attribute('name');
    const weight = await attribute('weight');
    const baseGroup = await group('base');
    const extra = await group('extra');
    await call('PATCH', `${base}/attributes/${name.id}`, {
      group_ids: [baseGroup.id]
    });
    await call('PATCH', `${base}/attributes/${weight.id}`, {
      group_ids: [extra.id]
    });
    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [baseGroup.id]
    });
    const family = await create(`/entity-types/${type.id}/families`, {
      code: 'apparel',
      label: 'Apparel',
      group_ids: [extra.id]
    });
    return { name, weight, type, family };
  };

  it('differs per channel and a family tightens but never loosens', async () => {
    const { name, weight, type, family } = await setup();
    const typeSet = await call('PUT', `${base}/entity-types/${type.id}/requirements`, {
      requirements: [{ channel: 'web', attribute_id: name.id }]
    });
    expect(typeSet.status).toBe(200);

    // The family repeats the inherited requirement and adds its own on another channel
    const familySet = await call('PUT', `${base}/families/${family.id}/requirements`, {
      requirements: [
        { channel: 'web', attribute_id: name.id },
        { channel: 'web', attribute_id: weight.id },
        { channel: 'amazon', attribute_id: name.id }
      ]
    });
    expect(familySet.body).toEqual([
      { channel: 'web', attribute_id: weight.id },
      { channel: 'amazon', attribute_id: name.id }
    ]);

    // Clearing the family requirements cannot clear what the type requires
    await call('PUT', `${base}/families/${family.id}/requirements`, {
      requirements: []
    });
    const effective = await call('GET', `${base}/families/${family.id}/effective`);
    expect(effective.body['requirements']).toEqual([
      { channel: 'web', attribute_id: name.id, inherited: true }
    ]);
  });

  it('refuses unknown channels and attributes outside the attribute set', async () => {
    const { name, weight, type, family } = await setup();
    const unknownChannel = await call('PUT', `${base}/families/${family.id}/requirements`, {
      requirements: [{ channel: 'nope', attribute_id: name.id }]
    });
    expect(unknownChannel.status).toBe(400);

    // weight is in a family group, so the type cannot require it
    const outside = await call('PUT', `${base}/entity-types/${type.id}/requirements`, {
      requirements: [{ channel: 'web', attribute_id: weight.id }]
    });
    expect(outside.status).toBe(400);
  });
});

describe('dormant values', () => {
  it('refreshes list values and inherited projections when attribute group membership changes', async () => {
    const baseGroup = await group('base');
    const extra = await group('extra');
    const colour = await attribute('colour', { group_ids: [baseGroup.id] });
    const weight = await attribute('weight', {
      group_ids: [extra.id],
      key_attribute: true,
      sources: ['ui']
    });
    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [baseGroup.id]
    });
    const family = await create(`/entity-types/${type.id}/families`, {
      code: 'furniture',
      label: 'Furniture',
      group_ids: [extra.id]
    });
    const definition = await create(`/families/${family.id}/variant-definitions`, {
      code: 'by_colour',
      label: 'By colour',
      levels: [{ axes: [colour.id], attributes: [] }]
    });
    const root = await create('/entities', {
      entity_type_id: type.id,
      variant_definition_id: definition.id
    });
    const variant = await create('/entities', {
      entity_type_id: type.id,
      parent_id: root.id,
      axis_values: { [colour.id]: 'Red' }
    });
    expect(
      (
        await call('PUT', `${base}/entities/${root.id}/values/${weight.id}/*/*/*`, {
          value: '5 kg'
        })
      ).status
    ).toBe(200);

    const listValues = async () => {
      const { status, body } = await call(
        'GET',
        `${base}/entities/search?entity_type_id=${type.id}&attribute_ids=${weight.id}`
      );
      expect(status).toBe(200);
      expect(body.items).toHaveLength(1);
      expect(body.items[0].entity.id).toBe(root.id);
      return body.items[0].values;
    };
    const inheritedValue = async () =>
      (await db.values.getResolved('default', variant.id))?.[weight.id];
    const setGroups = async (group_ids: string[]) => {
      const { status, body } = await call('PATCH', `${base}/attributes/${weight.id}`, {
        group_ids
      });
      expect(status).toBe(200);
      expect(body.sources).toEqual(['ui']);
    };

    expect(await listValues()).toEqual({ [weight.id]: '5 kg' });
    expect(await inheritedValue()).toEqual({ '||': '5 kg' });

    await setGroups([]);
    expect(await listValues()).toEqual({});
    expect(await inheritedValue()).toBeUndefined();

    await setGroups([extra.id]);
    expect(await listValues()).toEqual({ [weight.id]: '5 kg' });
    expect(await inheritedValue()).toEqual({ '||': '5 kg' });
  });

  it('keeps values when the family changes, hides them, and restores them', async () => {
    const name = await attribute('name');
    const weight = await attribute('weight');
    const baseGroup = await group('base');
    const extra = await group('extra');
    await call('PATCH', `${base}/attributes/${name.id}`, {
      group_ids: [baseGroup.id]
    });
    await call('PATCH', `${base}/attributes/${weight.id}`, {
      group_ids: [extra.id]
    });
    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [baseGroup.id]
    });
    const heavy = await create(`/entity-types/${type.id}/families`, {
      code: 'heavy',
      label: 'Heavy',
      group_ids: [extra.id]
    });
    const entity = await create('/entities', {
      entity_type_id: type.id,
      family_id: heavy.id
    });

    const put = (attributeId: string, value: string) =>
      call('PUT', `${base}/entities/${entity.id}/values/${attributeId}/*/*/*`, {
        value
      });
    expect((await put(name.id, 'Chair')).status).toBe(200);
    expect((await put(weight.id, '5')).status).toBe(200);

    const list = async (dormant = false) =>
      (
        await call(
          'GET',
          `${base}/entities/${entity.id}/values?locale=*&channel=*&include_dormant=${dormant}`
        )
      ).body as Json[];
    expect((await list()).map(v => v['attribute_id']).toSorted()).toEqual(
      [name.id, weight.id].toSorted()
    );

    // Move to the default family, which does not include the extra group
    await call('PATCH', `${base}/entities/${entity.id}`, {
      family_id: type.default_family_id
    });
    expect((await list()).map(v => v['attribute_id'])).toEqual([name.id]);
    const withDormant = await list(true);
    expect(withDormant.find(v => v['attribute_id'] === weight.id)).toMatchObject({
      dormant: true,
      value: '5'
    });
    // Writes outside the family are refused, and the stored value is untouched
    expect((await put(weight.id, '9')).status).toBe(400);

    await call('PATCH', `${base}/entities/${entity.id}`, {
      family_id: heavy.id
    });
    expect((await list()).find(v => v['attribute_id'] === weight.id)).toMatchObject({
      dormant: false,
      value: '5'
    });
  });
});

describe('scope', () => {
  it('hides local items from global lists but finds them by search', async () => {
    const type = await create('/entity-types', {
      code: 'product',
      label: 'Product'
    });
    await attribute('global_one');
    await attribute('local_one', {
      scope: { kind: 'entity_type', id: type.id }
    });

    const codes = async (query: string) =>
      ((await call('GET', `${base}/attributes${query}`)).body as Json[]).map(a => a['code']);
    expect(await codes('')).toEqual(['global_one']);
    expect(await codes('?include_local=true')).toEqual(['global_one', 'local_one']);
    expect(await codes('?q=local')).toEqual(['local_one']);
  });

  it('refuses a group scoped to another entity type and warns about another family', async () => {
    const product = await create('/entity-types', {
      code: 'product',
      label: 'Product'
    });
    const brand = await create('/entity-types', {
      code: 'brand',
      label: 'Brand'
    });
    const productOnly = await group('product_only', {
      scope: { kind: 'entity_type', id: product.id }
    });

    const refused = await call('PATCH', `${base}/entity-types/${brand.id}`, {
      base_group_ids: [productOnly.id]
    });
    expect(refused.status).toBe(400);

    const apparel = await create(`/entity-types/${product.id}/families`, {
      code: 'apparel',
      label: 'Apparel'
    });
    const local = await group('apparel_only', {
      scope: { kind: 'family', id: apparel.id }
    });
    const shoes = await create(`/entity-types/${product.id}/families`, {
      code: 'shoes',
      label: 'Shoes',
      group_ids: [local.id]
    });
    expect(shoes.warnings).toHaveLength(1);
    const own = await call('PATCH', `${base}/families/${apparel.id}`, {
      group_ids: [local.id]
    });
    expect(own.body['warnings']).toBeUndefined();
  });

  it('promotes in one step and demotes only when nothing outside uses the item', async () => {
    const product = await create('/entity-types', {
      code: 'product',
      label: 'Product'
    });
    const apparel = await create(`/entity-types/${product.id}/families`, {
      code: 'apparel',
      label: 'Apparel'
    });
    const item = await group('fit', {
      scope: { kind: 'family', id: apparel.id }
    });

    const promoted = await call('POST', `${base}/attribute-groups/${item.id}/promote`, {
      to: { kind: 'global' }
    });
    expect(promoted.body['scope']).toEqual({ kind: 'global' });
    const noWiden = await call('POST', `${base}/attribute-groups/${item.id}/promote`, {
      to: { kind: 'global' }
    });
    expect(noWiden.status).toBe(400);

    // Used by another family, so it cannot be narrowed to the first one
    const shoes = await create(`/entity-types/${product.id}/families`, {
      code: 'shoes',
      label: 'Shoes',
      group_ids: [item.id]
    });
    expect(shoes.id).toBeDefined();
    const demoted = await call('POST', `${base}/attribute-groups/${item.id}/demote`, {
      to: { kind: 'family', id: apparel.id }
    });
    expect(demoted.status).toBe(400);
    const toShoes = await call('POST', `${base}/attribute-groups/${item.id}/demote`, {
      to: { kind: 'family', id: shoes.id }
    });
    expect(toShoes.status).toBe(200);
  });

  it('deletes unused local groups and promotes used ones when the family is deleted', async () => {
    const product = await create('/entity-types', {
      code: 'product',
      label: 'Product'
    });
    const apparel = await create(`/entity-types/${product.id}/families`, {
      code: 'apparel',
      label: 'Apparel'
    });
    const unused = await group('unused', {
      scope: { kind: 'family', id: apparel.id }
    });
    const shared = await group('shared', {
      scope: { kind: 'family', id: apparel.id }
    });
    await create(`/entity-types/${product.id}/families`, {
      code: 'shoes',
      label: 'Shoes',
      group_ids: [shared.id]
    });
    await call('PATCH', `${base}/families/${apparel.id}`, {
      group_ids: [unused.id, shared.id]
    });

    expect((await call('DELETE', `${base}/families/${apparel.id}`)).status).toBe(200);
    const groups = (await call('GET', `${base}/attribute-groups?include_local=true`))
      .body as Json[];
    expect(groups.map(g => g['code'])).toEqual(['shared']);
    expect(groups[0]?.['scope']).toEqual({
      kind: 'entity_type',
      id: product.id
    });
  });
});

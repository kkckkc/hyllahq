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

type Json = { id: string; default_family_id: string; [key: string]: unknown };
const json = async (response: Response) => (await response.json()) as Json;

const createType = async (code: string, extra: Record<string, unknown> = {}, cookie = admin) =>
  call('POST', `${base}/entity-types`, { code, label: code, ...extra }, cookie);

describe('entity types API', () => {
  it('requires a signed in user and an administrator for changes', async () => {
    expect((await call('GET', `${base}/entity-types`, undefined, '')).status).toBe(401);
    expect((await createType('product', {}, member)).status).toBe(403);
    expect((await call('GET', `${base}/entity-types`, undefined, member)).status).toBe(200);
  });

  it('creates a type with a default family and base groups', async () => {
    const group = await json(
      await call('POST', `${base}/attribute-groups`, {
        code: 'basics',
        label: 'Basics'
      })
    );
    const response = await createType('product', {
      base_group_ids: [group['id']]
    });
    expect(response.status).toBe(201);
    const type = await json(response);
    expect(type).toMatchObject({
      code: 'product',
      plugin: null,
      base_group_ids: [group['id']]
    });

    const families = await (
      await call('GET', `${base}/entity-types/${type['id']}/families`)
    ).json();
    expect(families).toMatchObject([{ id: type['default_family_id'], is_default: true }]);
  });

  it('refuses duplicate, invalid and namespaced codes', async () => {
    expect((await createType('product')).status).toBe(201);
    expect((await createType('product')).status).toBe(409);
    expect((await createType('Bad Code')).status).toBe(400);
    expect((await createType('dpp.battery')).status).toBe(400);
    expect((await createType('x', { base_group_ids: ['missing'] })).status).toBe(400);
  });

  it('updates label and base groups', async () => {
    const group = await json(
      await call('POST', `${base}/attribute-groups`, {
        code: 'basics',
        label: 'Basics'
      })
    );
    const type = await json(await createType('product'));
    const updated = await json(
      await call('PATCH', `${base}/entity-types/${type['id']}`, {
        label: 'Goods',
        base_group_ids: [group['id']],
        code: 'other'
      })
    );
    expect(updated).toMatchObject({
      code: 'product',
      label: 'Goods',
      base_group_ids: [group['id']]
    });
  });

  it('sets, preserves and clears an icon', async () => {
    const type = await json(await createType('brand', { icon: 'tag' }));
    expect(type['icon']).toBe('tag');
    const path = `${base}/entity-types/${type.id}`;
    expect(await json(await call('PATCH', path, { label: 'Brand' }))).toMatchObject({
      icon: 'tag'
    });
    expect((await call('PATCH', path, { icon: 'unknown' })).status).toBe(400);
    expect((await call('PATCH', path, { icon: 'layers' }, member)).status).toBe(403);
    expect(await json(await call('PATCH', path, { icon: 'layers' }))).toMatchObject({
      icon: 'layers'
    });
    expect(await json(await call('GET', path))).toMatchObject({ icon: 'layers' });
    expect(await (await call('GET', `${base}/entity-types`)).json()).toMatchObject([
      { id: type.id, icon: 'layers' }
    ]);
    expect(await json(await call('PATCH', path, { icon: null }))).toMatchObject({ icon: null });
    expect(await json(await createType('material'))).toMatchObject({ icon: null });
  });

  it('does not let plugin types be changed', async () => {
    const now = new Date();
    await db.entities.createEntityType({
      id: 'plugin-type',
      workspace_id: 'default',
      code: 'dpp.battery',
      label: 'Battery',
      plugin: 'dpp',
      sort_order: 0,
      created_at: now,
      updated_at: now
    });
    const response = await call('PATCH', `${base}/entity-types/plugin-type`, {
      icon: 'tag'
    });
    expect(response.status).toBe(403);
    const family = await call('POST', `${base}/entity-types/plugin-type/families`, {
      code: 'f',
      label: 'F'
    });
    expect(family.status).toBe(403);
  });
});

describe('families API', () => {
  it('creates, updates and deletes families, never the default one', async () => {
    const group = await json(
      await call('POST', `${base}/attribute-groups`, {
        code: 'basics',
        label: 'Basics'
      })
    );
    const type = await json(await createType('product'));
    const path = `${base}/entity-types/${type['id']}/families`;

    const created = await call('POST', path, {
      code: 'shoes',
      label: 'Shoes',
      group_ids: [group['id']]
    });
    expect(created.status).toBe(201);
    const family = await json(created);
    expect(family).toMatchObject({
      is_default: false,
      group_ids: [group['id']]
    });
    expect((await call('POST', path, { code: 'shoes', label: 'Again' })).status).toBe(409);

    const updated = await json(
      await call('PATCH', `${base}/families/${family['id']}`, {
        label: 'Footwear',
        group_ids: []
      })
    );
    expect(updated).toMatchObject({ label: 'Footwear', group_ids: [] });

    expect((await call('DELETE', `${base}/families/${type['default_family_id']}`)).status).toBe(
      400
    );
    expect((await call('DELETE', `${base}/families/${family['id']}`)).status).toBe(200);
    expect((await call('DELETE', `${base}/families/${family['id']}`)).status).toBe(404);
  });

  it('keeps groups that types or families use', async () => {
    const group = await json(
      await call('POST', `${base}/attribute-groups`, {
        code: 'basics',
        label: 'Basics'
      })
    );
    await createType('product', { base_group_ids: [group['id']] });
    expect((await call('DELETE', `${base}/attribute-groups/${group['id']}`)).status).toBe(409);
  });
});

describe('entities API', () => {
  const setup = async () => {
    const type = await json(await createType('product'));
    const family = await json(
      await call('POST', `${base}/entity-types/${type['id']}/families`, {
        code: 'shoes',
        label: 'Shoes'
      })
    );
    return { type, family };
  };
  const createEntity = (body: Record<string, unknown>, cookie = admin) =>
    call('POST', `${base}/entities`, body, cookie);

  it('puts new entities in the default family as drafts', async () => {
    const { type } = await setup();
    expect((await createEntity({ entity_type_id: type['id'] }, member)).status).toBe(403);
    const response = await createEntity({ entity_type_id: type['id'] });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      entity_type_id: type['id'],
      family_id: type['default_family_id'],
      parent_id: null,
      status: 'draft'
    });
  });

  describe('initial values', () => {
    const withAttributes = async () => {
      const group = await json(
        await call('POST', `${base}/attribute-groups`, {
          code: 'basics',
          label: 'Basics'
        })
      );
      const attribute = async (code: string, type: string) =>
        (
          await json(
            await call('POST', `${base}/attributes`, {
              code,
              label: code,
              type,
              config: {},
              group_ids: [group['id']]
            })
          )
        )['id'];
      const type = await json(await createType('product', { base_group_ids: [group['id']] }));
      return {
        type,
        name: await attribute('name', 'text'),
        weight: await attribute('weight', 'number')
      };
    };
    const count = async (typeId: string) =>
      (await db.entities.listEntities('default', { entity_type_id: typeId })).length;

    it('stores the values with the new entity', async () => {
      const { type, name, weight } = await withAttributes();
      const response = await createEntity({
        entity_type_id: type['id'],
        values: [
          { attribute_id: name, value: 'Runner' },
          { attribute_id: weight, value: 12 }
        ]
      });
      expect(response.status).toBe(201);
      const entity = await json(response);
      const values = (await (
        await call('GET', `${base}/entities/${entity['id']}/values?locale=*&channel=*`)
      ).json()) as { attribute_id: string; value: unknown }[];
      expect(values.map(v => [v.attribute_id, v.value]).sort()).toEqual(
        [
          [name, 'Runner'],
          [weight, 12]
        ].sort()
      );
    });

    it('saves nothing when a value is rejected, and reports each one', async () => {
      const { type, name, weight } = await withAttributes();
      const response = await createEntity({
        entity_type_id: type['id'],
        values: [
          { attribute_id: name, value: 'Runner' },
          { attribute_id: weight, value: 'heavy' }
        ]
      });
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        data: { field_errors: Record<string, string> };
      };
      expect(Object.keys(body.data.field_errors)).toEqual([`${weight}:*:*:*`]);
      expect(await count(type['id'] as string)).toBe(0);
    });

    it('rejects values for attributes outside the family', async () => {
      const { type } = await withAttributes();
      const stray = await json(
        await call('POST', `${base}/attributes`, {
          code: 'stray',
          label: 'Stray',
          type: 'text'
        })
      );
      const response = await createEntity({
        entity_type_id: type['id'],
        values: [{ attribute_id: stray['id'], value: 'x' }]
      });
      expect(response.status).toBe(400);
      expect(await count(type['id'] as string)).toBe(0);
    });
  });

  it('searches records with paging, readable by viewers', async () => {
    const { type } = await setup();
    for (let index = 0; index < 3; index += 1) {
      expect((await createEntity({ entity_type_id: type['id'] })).status).toBe(201);
    }
    const search = (query: string, cookie = admin) =>
      call(
        'GET',
        `${base}/entities/search?entity_type_id=${type['id']}${query}`,
        undefined,
        cookie
      );

    const response = await search('&limit=2', member);
    expect(response.status).toBe(200);
    const page = (await response.json()) as {
      total: number;
      items: { entity: { id: string }; family_label: string; title: string }[];
    };
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(2);
    // A record without text values is titled by its id
    expect(page.items[0]?.title).toBe(page.items[0]?.entity.id);
    expect(page.items[0]?.family_label).toEqual(expect.any(String));

    const first = page.items[0]!.entity.id;
    const found = (await (await search(`&q=${first.slice(0, 8)}`)).json()) as {
      total: number;
    };
    expect(found.total).toBe(1);
    expect(((await (await search('&offset=2')).json()) as { items: unknown[] }).items).toHaveLength(
      1
    );

    expect((await search('&limit=0')).status).toBe(400);
    expect((await search('&limit=101')).status).toBe(400);
    expect((await search('', '')).status).toBe(401);
  });

  it('only creates variants under a parent that has a variant definition', async () => {
    const { type, family } = await setup();
    const parent = await json(
      await createEntity({
        entity_type_id: type['id'],
        family_id: family['id']
      })
    );
    expect(
      (
        await createEntity({
          entity_type_id: type['id'],
          parent_id: parent['id']
        })
      ).status
    ).toBe(400);
  });

  it('refuses families and parents of another type', async () => {
    const { type, family } = await setup();
    const other = await json(await createType('brand'));
    expect(
      (
        await createEntity({
          entity_type_id: other['id'],
          family_id: family['id']
        })
      ).status
    ).toBe(400);
    const parent = await json(await createEntity({ entity_type_id: type['id'] }));
    expect(
      (
        await createEntity({
          entity_type_id: other['id'],
          parent_id: parent['id']
        })
      ).status
    ).toBe(400);
    expect((await createEntity({ entity_type_id: 'missing' })).status).toBe(404);
  });

  it('changes status and family', async () => {
    const { type, family } = await setup();
    const entity = await json(await createEntity({ entity_type_id: type['id'] }));
    const updated = await json(
      await call('PATCH', `${base}/entities/${entity['id']}`, {
        status: 'active',
        family_id: family['id']
      })
    );
    expect(updated).toMatchObject({
      status: 'active',
      family_id: family['id']
    });
    expect((await call('GET', `${base}/entities/${entity['id']}`)).status).toBe(200);
    expect((await call('GET', `${base}/entities/nope`)).status).toBe(404);
  });

  it('deletes an entity for editors only', async () => {
    const { type } = await setup();
    const entity = await json(await createEntity({ entity_type_id: type['id'] }));
    const path = `${base}/entities/${entity['id']}`;
    expect((await call('DELETE', path, undefined, member)).status).toBe(403);
    expect((await call('DELETE', path)).status).toBe(200);
    expect((await call('GET', path)).status).toBe(404);
    expect((await call('DELETE', path)).status).toBe(404);
  });

  it('does not delete a family that has entities', async () => {
    const { type, family } = await setup();
    await createEntity({ entity_type_id: type['id'], family_id: family['id'] });
    expect((await call('DELETE', `${base}/families/${family['id']}`)).status).toBe(409);
  });
});

describe('entity list titles', () => {
  it('titles records in the locale the list is filtered to', async () => {
    const now = new Date();
    for (const [code, fallback] of [
      ['en', null],
      ['sv', 'en']
    ] as const) {
      await db.locales.createLocale({
        workspace_id: 'default',
        code,
        label: code,
        fallback_code: fallback,
        enabled: true,
        created_at: now
      });
    }
    const group = await json(
      await call('POST', `${base}/attribute-groups`, { code: 'general', label: 'General' })
    );
    const name = await json(
      await call('POST', `${base}/attributes`, {
        code: 'name',
        label: 'Name',
        type: 'text',
        config: {},
        localizable: true,
        key_attribute: true,
        group_ids: [group['id']]
      })
    );
    const type = await json(await createType('product', { base_group_ids: [group['id']] }));
    const entity = await json(
      await call('POST', `${base}/entities`, { entity_type_id: type['id'] })
    );
    for (const [locale, value] of [
      ['en', 'Chair'],
      ['sv', 'Stol']
    ]) {
      expect(
        (
          await call('PUT', `${base}/entities/${entity['id']}/values/${name['id']}/${locale}/*/*`, {
            value
          })
        ).status
      ).toBe(200);
    }

    const titleIn = async (query: string) => {
      const response = await call(
        'GET',
        `${base}/entities/search?entity_type_id=${type['id']}${query}`
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { items: { title: string }[] }).items[0]?.title;
    };
    expect(await titleIn('&locale=sv')).toBe('Stol');
    expect(await titleIn('&locale=en')).toBe('Chair');
  });
});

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
const base = '/workspaces/default/channels';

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
  for (const code of ['en', 'sv-SE']) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });
  }
});

afterEach(() => db.core.close());

const createChannel = (body: Record<string, unknown>, cookie = admin) =>
  call('POST', base, { label: body['code'], ...body }, cookie);

describe('channels', () => {
  it('creates, lists, updates and deletes a channel', async () => {
    const created = await createChannel({
      code: 'web',
      locale_codes: ['sv-SE', 'en']
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      code: 'web',
      locale_codes: ['en', 'sv-SE'],
      syndication_level: null
    });

    const listed = await call('GET', base, undefined, member);
    expect(((await listed.json()) as unknown[]).length).toBe(1);

    const updated = await call('PATCH', `${base}/web`, {
      label: 'Web shop',
      locale_codes: ['en'],
      syndication_level: 2
    });
    expect(await updated.json()).toMatchObject({
      label: 'Web shop',
      locale_codes: ['en'],
      syndication_level: 2
    });

    // Fields left out are kept
    const kept = await call('PATCH', `${base}/web`, { label: 'Shop' });
    expect(await kept.json()).toMatchObject({
      locale_codes: ['en'],
      syndication_level: 2
    });
    const cleared = await call('PATCH', `${base}/web`, {
      syndication_level: null
    });
    expect(await cleared.json()).toMatchObject({ syndication_level: null });

    expect((await call('DELETE', `${base}/web`)).status).toBe(200);
    expect((await call('DELETE', `${base}/web`)).status).toBe(404);
  });

  it('keeps currencies and attribute mappings, and shapes the export with them', async () => {
    const attribute = (code: string, type: string) =>
      db.attributes.createAttribute({
        id: code,
        workspace_id: 'default',
        code,
        label: code,
        description: '',
        type,
        config: {},
        scope_kind: 'global',
        scope_id: null,
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui', '*'],
        sort_order: 0,
        archived: false,
        created_at: new Date(),
        updated_at: new Date()
      } as never);
    await attribute('brand', 'text');
    await attribute('price', 'price');

    const created = await createChannel({
      code: 'web',
      currency_codes: ['SEK', 'EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: ' manufacturer ' }]
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      currency_codes: ['EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: 'manufacturer' }]
    });

    // Fields left out are kept
    const kept = await call('PATCH', `${base}/web`, { label: 'Web shop' });
    expect(await kept.json()).toMatchObject({
      currency_codes: ['EUR', 'SEK'],
      attribute_mappings: [{ attribute_id: 'brand', target_field: 'manufacturer' }]
    });

    expect((await call('PATCH', `${base}/web`, { currency_codes: ['sek'] })).status).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/web`, {
          attribute_mappings: [{ attribute_id: 'missing', target_field: 'x' }]
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `${base}/web`, {
          attribute_mappings: [
            { attribute_id: 'brand', target_field: 'x' },
            { attribute_id: 'price', target_field: 'x' }
          ]
        })
      ).status
    ).toBe(400);
    expect((await call('GET', `${base}/web/export`)).status).toBe(200);
  });

  it('reshapes the export with value maps, units and templates', async () => {
    const create = async (path: string, body: object) => {
      const response = await call('POST', `/workspaces/default/${path}`, body);
      expect(response.status).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };
    // Values are only accepted for attributes of the groups of the type
    const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
    const attribute = (code: string, type: string, config: object = {}) =>
      create('attributes', { code, label: code, type, config, group_ids: [group] });
    const brand = await attribute('brand', 'text');
    const color = await attribute('color', 'select', {
      options: [{ code: 'red', label: 'Red' }]
    });
    const length = await attribute('length', 'measurement', {
      family: 'length',
      default_unit: 'm'
    });
    await attribute('tabulated', 'table', { columns: [{ code: 'a', label: 'A', kind: 'text' }] });
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv',
      label: 'Swedish',
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });

    const mapping = { attribute_id: color, target_field: 'colour' };
    const template = { target_field: 'title', template: '{brand}' };
    const refused = async (changes: object) => {
      const response = await call('PATCH', `${base}/web`, changes);
      expect(response.status).toBe(400);
    };
    expect((await createChannel({ code: 'web' })).status).toBe(201);
    await refused({ attribute_mappings: [{ ...mapping, unit: 'cm' }] });
    await refused({ attribute_mappings: [{ ...mapping, value_map: { blue: 'Navy' } }] });
    await refused({
      attribute_mappings: [{ ...mapping, locale_value_maps: { de: { red: 'r' } } }]
    });
    await refused({
      attribute_mappings: [{ attribute_id: length, target_field: 'l', unit: 'kg' }]
    });
    await refused({
      attribute_mappings: [{ attribute_id: length, target_field: 'l', decimals: 1 }]
    });
    await refused({ templates: [{ ...template, template: '{brand' }] });
    await refused({ templates: [{ ...template, template: '{nope}' }] });
    await refused({ templates: [{ ...template, template: '{tabulated}' }] });
    await refused({ templates: [{ ...template, template: '{tabulated[0].b}' }] });
    await refused({ templates: [{ ...template, template: '{brand[0]}' }] });
    await refused({ templates: [{ ...template, limit: { max: 0, unit: 'bytes' } }] });
    await refused({ templates: [{ ...template, locale_templates: { de: 'x' } }] });
    await refused({ templates: [template, template] });

    const saved = await call('PATCH', `${base}/web`, {
      attribute_mappings: [
        { ...mapping, value_map: { red: 'Crimson' }, locale_value_maps: { sv: { red: 'Röd' } } },
        { attribute_id: length, target_field: 'size', unit: 'cm', decimals: 0 }
      ],
      templates: [
        {
          ...template,
          template: '{brand}[ {color}], {length}[ {tabulated[0].a}]',
          limit: { max: 150, unit: 'bytes' }
        }
      ]
    });
    expect(saved.status).toBe(200);
    expect(await saved.clone().json()).toMatchObject({
      templates: [{ limit: { max: 150, unit: 'bytes' } }]
    });
    // A field name taken by a mapping is taken for a template sent on its own too
    await refused({ templates: [{ ...template, target_field: 'colour' }] });

    await create('entity-types', { code: 'product', label: 'Product' });
    const type = await db.entities.getEntityTypeByCode('default', 'product');
    await db.entities.setEntityTypeGroups('default', type!.id, [group]);
    const created = await call('POST', '/workspaces/default/entities', {
      entity_type_id: type!.id
    });
    const { id } = (await created.json()) as { id: string };
    for (const [attribute_id, value] of [
      [brand, 'Acme'],
      [color, 'red'],
      [length, { amount: 1.234, unit: 'm' }]
    ]) {
      const set = await call(
        'PUT',
        `/workspaces/default/entities/${id}/values/${attribute_id}/*/*/*`,
        { value }
      );
      expect(set.status).toBe(200);
    }

    const exported = async (locale = '') =>
      (await (await call('GET', `${base}/web/export${locale}`)).json()) as { values: unknown }[];
    expect((await exported())[0]?.values).toEqual({
      brand: 'Acme',
      colour: 'Crimson',
      size: { amount: 123, unit: 'cm' },
      title: 'Acme Crimson, 123 cm'
    });
    expect((await exported('?locale=sv'))[0]?.values).toMatchObject({
      colour: 'Röd',
      title: 'Acme Röd, 123 cm'
    });

    const preview = (body: object, cookie = admin) =>
      call('POST', `${base}/web/field-preview`, body, cookie);
    const sample = async (body: object, cookie = admin) => {
      const response = await preview(body, cookie);
      expect(response.status, await response.clone().text()).toBe(200);
      return await response.json();
    };
    // A draft takes the place of the saved field, and is not saved
    const navy = { attribute_id: color, value_map: { red: 'Navy' } };
    expect(await sample({ replaces: 'colour', mapping: navy })).toEqual([
      { entity_id: id, title: 'Acme', value: 'Navy', size: null }
    ]);
    expect(await sample({ mapping: { attribute_id: color } }, member)).toMatchObject([
      { value: 'red' }
    ]);
    // Values of other fields go in a template as the channel names them
    expect(
      await sample({
        locale: 'sv',
        template: { template: '{brand} {color}', limit: { max: 5, unit: 'characters' } }
      })
    ).toMatchObject([{ value: 'Acme', size: 8 }]);
    expect(await sample({ template: { template: '{brand}' } })).toMatchObject([{ size: 4 }]);
    expect((await exported())[0]?.values).toMatchObject({ colour: 'Crimson' });
    expect((await preview({ template: { template: '{nope}' } })).status).toBe(400);
    expect((await preview({})).status).toBe(400);
    expect((await preview({ mapping: navy, template: { template: 'x' } })).status).toBe(400);
  });

  it('serves localized structured data with the channel currency and rejects unnamed products', async () => {
    const create = async (path: string, body: object) => {
      const response = await call('POST', `/workspaces/default/${path}`, body);
      expect(response.status, await response.clone().text()).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };
    const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
    const name = await create('attributes', {
      code: 'name',
      label: 'Name',
      type: 'text',
      config: {},
      localizable: true,
      group_ids: [group]
    });
    const price = await create('attributes', {
      code: 'price',
      label: 'Price',
      type: 'price',
      config: {},
      group_ids: [group]
    });
    const type = await create('entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [group]
    });
    expect(
      (
        await createChannel({
          code: 'web',
          locale_codes: ['en', 'sv-SE'],
          currency_codes: ['SEK'],
          attribute_mappings: [
            { attribute_id: name, target_field: 'name' },
            { attribute_id: price, target_field: 'price' }
          ]
        })
      ).status
    ).toBe(201);
    const id = await create('entities', {
      entity_type_id: type,
      values: [
        { attribute_id: name, locale: 'en', value: 'Chair' },
        { attribute_id: name, locale: 'sv-SE', value: 'Stol' },
        {
          attribute_id: price,
          value: [
            { amount: '399.90', currency: 'SEK' },
            { amount: '39.90', currency: 'EUR' }
          ]
        }
      ]
    });
    const path = `${base}/web/products/${id}/structured-data`;
    const response = await call('GET', `${path}?locale=sv-SE`, undefined, member);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Stol',
      sku: id,
      offers: [{ '@type': 'Offer', price: '399.90', priceCurrency: 'SEK' }]
    });
    expect(await (await call('GET', `${path}?locale=en`)).json()).toMatchObject({ name: 'Chair' });
    expect((await call('GET', path)).status).toBe(400);
  });

  it('lets only administrators make changes', async () => {
    expect((await createChannel({ code: 'web' }, member)).status).toBe(403);
    await createChannel({ code: 'web' });
    expect((await call('PATCH', `${base}/web`, { label: 'x' }, member)).status).toBe(403);
    expect((await call('DELETE', `${base}/web`, undefined, member)).status).toBe(403);
  });

  it('rejects a duplicate code, a bad code and an unknown locale', async () => {
    await createChannel({ code: 'web' });
    expect((await createChannel({ code: 'web' })).status).toBe(409);
    expect((await createChannel({ code: 'Web' })).status).toBe(400);
    expect((await createChannel({ code: 'print', locale_codes: ['de'] })).status).toBe(400);
    expect((await call('GET', base)).status).toBe(200);
    expect(((await (await call('GET', base)).json()) as unknown[]).length).toBe(1);
    expect((await call('PATCH', `${base}/web`, { locale_codes: ['de'] })).status).toBe(400);
  });

  it('releases its category trees when a channel is deleted', async () => {
    await call('POST', '/workspaces/default/category-trees', {
      code: 'shop',
      label: 'Shop'
    });
    await createChannel({
      code: 'web',
      category_trees: [{ tree_code: 'shop', role: 'navigation' }]
    });
    expect((await call('DELETE', '/workspaces/default/category-trees/shop')).status).toBe(409);
    expect((await call('DELETE', `${base}/web`)).status).toBe(200);
    expect((await call('DELETE', '/workspaces/default/category-trees/shop')).status).toBe(200);
  });
});

it('is paused and resumed by those who may change it, which is logged once', async () => {
  const at = `${base}/shop`;
  await call('POST', base, { code: 'shop', label: 'Shop' });
  expect((await call('POST', `${at}/pause`, {}, member)).status).toBe(403);
  expect((await call('POST', `${base}/gone/pause`, {})).status).toBe(404);
  const change = async (command: string) =>
    ((await (await call('POST', `${at}/${command}`, {})).json()) as { paused: unknown }).paused;
  const paused = await change('pause');
  expect(paused).toEqual({ at: expect.any(String), by: { id: expect.any(String), name: 'admin' } });
  expect(await change('pause')).toEqual(paused);
  // Editing it neither resumes it nor logs the pause again
  const edited = await call('PATCH', at, { label: 'Store' });
  expect(await edited.json()).toMatchObject({ label: 'Store', paused });
  expect(await change('resume')).toBeNull();
  expect(await change('resume')).toBeNull();
  const log = (await (
    await call('GET', '/workspaces/default/audit?kind=channel&action=update')
  ).json()) as { items: { old_value: object; new_value: object }[] };
  expect(log.items.map(item => 'paused' in item.new_value)).toEqual([true, false, true]);
  expect([log.items[0], log.items[2]]).toMatchObject([
    { old_value: { paused: true }, new_value: { paused: false } },
    { old_value: { paused: false }, new_value: { paused: true } }
  ]);
});

describe('the market of a catalog', () => {
  const catalogs = '/workspaces/default/catalogs';
  const json = async (response: Response | Promise<Response>, status = 200) => {
    const settled = await response;
    expect(settled.status, await settled.clone().text()).toBe(status);
    return settled.json();
  };
  const channelOf = async (code: string) =>
    ((await json(call('GET', base))) as { code: string }[]).find(one => one.code === code);
  const followed = {
    locale_codes: ['en', 'sv-SE'],
    locales_from: 'catalog',
    currency_codes: ['SEK'],
    currencies_from: 'catalog'
  };

  beforeEach(async () => {
    const market = { country: 'SE', size_system: 'EU', currency_codes: ['SEK'] };
    const created = await json(
      call('POST', catalogs, {
        code: 'sweden',
        label: 'Sweden',
        ...market,
        locale_codes: ['sv-SE', 'en']
      }),
      201
    );
    expect(created).toMatchObject({ ...market, locale_codes: ['en', 'sv-SE'] });
    await json(call('POST', catalogs, { code: 'other', label: 'Other' }), 201);
  });

  it('is followed by its channels unless they have their own', async () => {
    expect(await json(createChannel({ code: 'web', catalog_code: 'sweden' }), 201)).toMatchObject(
      followed
    );
    // One of the two can be its own, also when that is nothing
    expect(
      await json(createChannel({ code: 'print', catalog_code: 'sweden', currency_codes: [] }), 201)
    ).toMatchObject({ ...followed, currency_codes: [], currencies_from: 'channel' });

    await json(call('PATCH', `${catalogs}/sweden`, { currency_codes: ['EUR'] }));
    await json(call('PATCH', `${catalogs}/sweden`, { label: 'Sverige' }));
    expect(await channelOf('web')).toMatchObject({ ...followed, currency_codes: ['EUR'] });
    expect(await channelOf('print')).toMatchObject({ currency_codes: [] });

    expect(await json(call('PATCH', `${base}/web`, { locale_codes: ['en'] }))).toMatchObject({
      locale_codes: ['en'],
      locales_from: 'channel',
      currencies_from: 'catalog'
    });
    expect(await json(call('PATCH', `${base}/web`, { locale_codes: null }))).toMatchObject({
      locale_codes: ['en', 'sv-SE'],
      locales_from: 'catalog'
    });
  });

  it('changes with the catalog of the channel, and stays when it leaves for none', async () => {
    await createChannel({ code: 'web', catalog_code: 'sweden' });
    expect(await json(call('PATCH', `${base}/web`, { catalog_code: 'other' }))).toMatchObject({
      locale_codes: [],
      locales_from: 'catalog',
      currency_codes: []
    });
    await json(call('PATCH', `${base}/web`, { catalog_code: 'sweden' }));
    const left = { ...followed, locales_from: 'channel', currencies_from: 'channel' };
    expect(await json(call('PATCH', `${base}/web`, { catalog_code: null }))).toMatchObject(left);
    expect(await channelOf('web')).toMatchObject(left);
  });

  it('refuses to follow nothing and what does not exist', async () => {
    expect((await createChannel({ code: 'web', locale_codes: null })).status).toBe(400);
    expect(await json(createChannel({ code: 'web' }), 201)).toMatchObject({
      locale_codes: [],
      locales_from: 'channel',
      currencies_from: 'channel'
    });
    expect((await call('PATCH', `${base}/web`, { currency_codes: null })).status).toBe(400);
    for (const body of [{ locale_codes: ['de'] }, { country: 'XX' }, { size_system: 'MOON' }]) {
      expect((await call('PATCH', `${catalogs}/sweden`, body)).status).toBe(400);
    }
    expect((await call('PATCH', `${catalogs}/sweden`, { country: 'NO' }, member)).status).toBe(403);
    expect((await call('DELETE', '/workspaces/default/locales/sv-SE')).status).toBe(409);
  });

  it('decides the prices of an export and is logged', async () => {
    const create = async (path: string, body: unknown) =>
      ((await json(call('POST', `/workspaces/default/${path}`, body), 201)) as { id: string }).id;
    const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
    const price = await create('attributes', {
      code: 'price',
      label: 'Price',
      type: 'price',
      config: {},
      group_ids: [group]
    });
    const type = await create('entity-types', {
      code: 'product',
      label: 'Product',
      base_group_ids: [group]
    });
    const id = await create('entities', {
      entity_type_id: type,
      values: [
        {
          attribute_id: price,
          value: [
            { amount: '399.90', currency: 'SEK' },
            { amount: '39.90', currency: 'EUR' }
          ]
        }
      ]
    });
    await json(
      call('POST', `/workspaces/default/entities/${id}/catalogs`, { catalog_code: 'sweden' })
    );
    await createChannel({ code: 'web', catalog_code: 'sweden' });
    const currencies = async () => {
      const [exported] = (await json(call('GET', `${base}/web/export`))) as {
        values: Record<string, { currency: string }[]>;
      }[];
      return exported?.values['price']?.map(one => one.currency);
    };
    expect(await currencies()).toEqual(['SEK']);
    await json(call('PATCH', `${catalogs}/sweden`, { currency_codes: ['EUR'] }));
    expect(await currencies()).toEqual(['EUR']);

    const log = (await json(
      call('GET', '/workspaces/default/audit?kind=catalog&action=update')
    )) as { items: unknown[] };
    expect(log.items).toMatchObject([
      { old_value: { currency_codes: ['SEK'] }, new_value: { currency_codes: ['EUR'] } }
    ]);
  });
});

describe('a field of a channel that gets another name', () => {
  it('is followed by the columns and rules of its delivery targets', async () => {
    const created = await createChannel({ code: 'feed', locale_codes: ['en'] });
    expect(created.status).toBe(201);
    const attribute = { id: 'sales_name' };
    await db.attributes.createAttribute({
      id: attribute.id,
      workspace_id: 'default',
      code: 'sales_name',
      label: 'Sales name',
      description: '',
      type: 'text',
      config: {},
      scope_kind: 'global',
      scope_id: null,
      localizable: false,
      scopable: false,
      key_attribute: false,
      overridable: false,
      sources: ['ui', '*'],
      sort_order: 0,
      archived: false,
      created_at: new Date(),
      updated_at: new Date()
    } as never);
    const targets = `${base}/feed/deliveries`;
    const target = await call('POST', targets, {
      name: 'File',
      method: 'file',
      format: 'csv',
      locale: 'en',
      follows: 'releases',
      validation_rules: [{ field: attribute.id, required: true }],
      output_template: [{ name: 'Name', source: { type: 'field', field: attribute.id } }]
    });
    expect(target.status).toBe(201);
    const change = async (body: object) => {
      const response = await call('PATCH', `${base}/feed`, body);
      expect(response.status).toBe(200);
      const [saved] = (await (await call('GET', targets)).json()) as {
        output_template: { source: { field: string } }[];
        validation_rules: { field: string }[];
      }[];
      return [saved!.output_template[0]!.source.field, saved!.validation_rules[0]!.field];
    };
    const mapping = (target_field: string) => ({
      attribute_mappings: [{ attribute_id: attribute.id, target_field }]
    });
    expect(await change(mapping('title'))).toEqual(['title', 'title']);
    expect(await change(mapping('name'))).toEqual(['name', 'name']);
    expect(await change({ label: 'Shop feed' })).toEqual(['name', 'name']);
    expect(await change({ attribute_mappings: [] })).toEqual([attribute.id, attribute.id]);
    const [stored] = await db.deliveries.listTargets('default', 'feed');
    expect(stored!.renamed_fields).toEqual({ title: attribute.id, name: attribute.id });
  });
});

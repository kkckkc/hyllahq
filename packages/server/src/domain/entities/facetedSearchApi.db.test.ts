import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { checkMapping } from '../transfers/importMapping';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let group: string;
let attributes: Record<'name' | 'note' | 'color' | 'sizes' | 'weight' | 'launch', string>;
let chairs: string;
let armchairs: string;
/** In the shop catalog; red at the root, with a blue variant placed in armchairs. */
let chair: string;
let variant: string;
/** In no catalog; green. */
let table: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect([200, 201], `${method} ${path} ${await response.clone().text()}`).toContain(
    response.status
  );
  return (await response.json()) as T;
};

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

const userWith = async (
  username: string,
  grant: { catalogs?: string[]; locales?: string[]; attribute_groups?: string[] }
) => {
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
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [], ...grant }],
    now
  );
  return login(username);
};

const put = (entity: string, attribute: string, value: unknown, locale = '*', channel = '*') =>
  send('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/${channel}`, { value });

type Filter = {
  attribute_id: string;
  values?: string[];
  min?: string | number;
  max?: string | number;
};

/** A query string as the API client writes it, with lists and objects in bracket notation. */
const queryOf = (query: Record<string, unknown>) => {
  const params = new URLSearchParams();
  const add = (key: string, value: unknown) => {
    if (value === undefined) return;
    if (typeof value === 'object' && value !== null) {
      for (const [part, inner] of Object.entries(value)) add(`${key}[${part}]`, inner);
    } else params.append(key, String(value));
  };
  for (const [key, value] of Object.entries(query)) add(key, value);
  return params.toString();
};

type Query = Record<string, unknown> & { attribute_filters?: Filter[] };

const search = async (query: Query = {}, cookie = admin) => {
  const response = await call(
    'GET',
    `${base}/entities/search?${queryOf({ entity_type_id: typeId, ...query })}`,
    undefined,
    cookie
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: { entity: { id: string } }[] };
  return body.items.map(item => item.entity.id).toSorted();
};

const facets = async (ids: string[], query: Query = {}, cookie = admin) => {
  const response = await call(
    'GET',
    `${base}/entities/facets?${queryOf({ entity_type_id: typeId, facet_ids: ids.join(','), ...query })}`,
    undefined,
    cookie
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    facets: Record<string, { value: string; count: number }[]>;
  };
  return Object.fromEntries(
    Object.entries(body.facets).map(([id, values]) => [
      id,
      Object.fromEntries(values.map(({ value, count }) => [value, count]))
    ])
  );
};

const only = (attribute: keyof typeof attributes, ...values: string[]) => ({
  attribute_filters: [{ attribute_id: attributes[attribute], values }]
});

const sorted = (...ids: string[]) => ids.toSorted();

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const code of ['en', 'sv-SE']) {
    await send('POST', `${base}/locales`, { code, label: code });
  }
  await send('POST', `${base}/catalogs`, { code: 'shop', label: 'Shop' });
  await send('POST', `${base}/channels`, {
    code: 'web',
    label: 'Web',
    catalog_code: 'shop',
    locale_codes: ['en', 'sv-SE']
  });
  await send('POST', `${base}/channels`, { code: 'print', label: 'Print' });
  group = (await send('POST', `${base}/attribute-groups`, { code: 'all', label: 'All' })).id;
  typeId = (
    await send('POST', `${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      can_be_categorized: true,
      base_group_ids: [group]
    })
  ).id;
  const attribute = async (code: string, type: string, extra: Record<string, unknown> = {}) =>
    (
      await send('POST', `${base}/attributes`, {
        code,
        label: code,
        type,
        group_ids: [group],
        config: {},
        ...extra
      })
    ).id;
  const options = (codes: string[]) => ({
    config: { options: codes.map(code => ({ code, label: code })) }
  });
  attributes = {
    name: await attribute('name', 'text', { localizable: true }),
    note: await attribute('note', 'text', { scopable: true }),
    color: await attribute('color', 'select', options(['red', 'blue', 'green'])),
    sizes: await attribute('sizes', 'multi_select', options(['s', 'm', 'l'])),
    weight: await attribute('weight', 'number', { config: { decimals: 1 } }),
    launch: await attribute('launch', 'date')
  };

  await send('POST', `${base}/category-trees`, { code: 'main', label: 'Main', kind: 'master' });
  const categories = `${base}/category-trees/main/categories`;
  chairs = (await send('POST', categories, { code: 'chairs', label: 'Chairs' })).id;
  armchairs = (
    await send('POST', categories, { code: 'armchairs', label: 'Armchairs', parent_id: chairs })
  ).id;

  const record = async (body: Record<string, unknown>) =>
    (await send('POST', `${base}/entities`, { entity_type_id: typeId, ...body })).id;
  chair = await record({ catalog_codes: ['shop'], status: 'active' });
  // A variant without a definition, so that it may set any attribute
  const root = (await db.entities.getEntity('default', chair))!;
  variant = randomUUID();
  await db.entities.createEntity({ ...root, id: variant, parent_id: chair, status: 'draft' });
  table = await record({});
  await send('POST', `${base}/entities/${variant}/categories`, { category_id: armchairs });

  await put(chair, attributes.name, 'Oak chair', 'en');
  await put(chair, attributes.name, 'Ekstol', 'sv-SE');
  await put(chair, attributes.color, 'red');
  await put(chair, attributes.sizes, ['s', 'm']);
  await put(chair, attributes.weight, 4.5);
  await put(chair, attributes.launch, '2026-03-01');
  await put(chair, attributes.note, 'generic');
  await put(chair, attributes.note, 'online', '*', 'web');
  await put(variant, attributes.color, 'blue');
  await put(table, attributes.name, 'Pine table', 'en');
  await put(table, attributes.color, 'green');
  await put(table, attributes.weight, 20);
  await put(table, attributes.launch, '2027-01-15');
});

afterEach(() => db.core.close());

describe('record search filters', () => {
  it('matches option, list, number and date values of a record or its variants', async () => {
    expect(await search(only('color', 'red'))).toEqual([chair]);
    expect(await search(only('color', 'blue'))).toEqual([chair]);
    expect(await search(only('color', 'blue', 'green'))).toEqual(sorted(chair, table));
    expect(await search(only('sizes', 'm'))).toEqual([chair]);
    const range = (attribute: string, bounds: Partial<Filter>) =>
      search({ attribute_filters: [{ attribute_id: attribute, ...bounds }] });
    expect(await range(attributes.weight, { min: 5 })).toEqual([table]);
    expect(await range(attributes.weight, { min: 4.5, max: 10 })).toEqual([chair]);
    expect(await range(attributes.launch, { max: '2026-12-31' })).toEqual([chair]);
    // Every filter has to match
    expect(
      await search({
        attribute_filters: [
          { attribute_id: attributes.color, values: ['red'] },
          { attribute_id: attributes.weight, min: 10 }
        ]
      })
    ).toEqual([]);
  });

  it('filters by category, with the categories below it and the variants', async () => {
    expect(await search({ category_ids: [chairs] })).toEqual([chair]);
    expect(await search({ category_ids: [armchairs] })).toEqual([chair]);
    expect(await search({ category_ids: [randomUUID()] })).toEqual([]);
  });

  it('matches any of several categories and families', async () => {
    const tables = (
      await send('POST', `${base}/category-trees/main/categories`, { code: 't', label: 'Tables' })
    ).id;
    await send('POST', `${base}/entities/${table}/categories`, { category_id: tables });
    expect(await search({ category_ids: [tables] })).toEqual([table]);
    expect(await search({ category_ids: [armchairs, tables] })).toEqual(sorted(chair, table));
    expect(await search({ category_ids: [randomUUID(), tables] })).toEqual([table]);

    const lamps = (
      await send('POST', `${base}/entity-types/${typeId}/families`, {
        code: 'lamps',
        label: 'Lamps'
      })
    ).id;
    await send('PATCH', `${base}/entities/${table}`, { family_id: lamps });
    const defaultFamily = (await db.entities.getEntity('default', chair))!.family_id;
    expect(await search({ family_ids: [lamps] })).toEqual([table]);
    expect(await search({ family_ids: [defaultFamily] })).toEqual([chair]);
    expect(await search({ family_ids: [lamps, defaultFamily] })).toEqual(sorted(chair, table));
    expect(await facets(['family'], { family_ids: [lamps] })).toEqual({
      family: { [lamps]: 1, [defaultFamily]: 1 }
    });
  });

  it('narrows a channel to its catalog and reads the channel values', async () => {
    expect(await search({ channel: 'web' })).toEqual([chair]);
    expect(await search({ channel: 'print' })).toEqual(sorted(chair, table));
    expect(await search({ channel: 'missing' })).toEqual([]);
    expect(await search({ channel: 'web', ...only('note', 'online') })).toEqual([chair]);
    // The value without a channel is replaced on web, and only there
    expect(await search({ channel: 'web', ...only('note', 'generic') })).toEqual([]);
    expect(await search({ channel: 'print', ...only('note', 'generic') })).toEqual([chair]);
    expect(await search({ channel: 'print', ...only('note', 'online') })).toEqual([]);
  });

  it('reads localised values in the locale asked for', async () => {
    expect(await search(only('name', 'Ekstol'))).toEqual([chair]);
    expect(await search({ locale: 'sv-SE', ...only('name', 'Ekstol') })).toEqual([chair]);
    expect(await search({ locale: 'en', ...only('name', 'Ekstol') })).toEqual([]);
  });

  it('searches text of at least three characters', async () => {
    expect(await search({ q: 'OAK CH' })).toEqual([chair]);
    expect(await search({ q: 'tab' })).toEqual([table]);
    for (const path of [
      `/entities/search?entity_type_id=${typeId}&q=ta`,
      `/entities/facets?entity_type_id=${typeId}&facet_ids=status&q=ta`,
      `/records?root_matches=true&entity_type_id=${typeId}&q=ta`
    ]) {
      expect((await call('GET', `${base}${path}`)).status, path).toBe(400);
    }
    expect(await search({ q: 'no "such" AND thing*' })).toEqual([]);
  });

  it('follows edits and removals', async () => {
    await put(table, attributes.color, 'red');
    expect(await search(only('color', 'red'))).toEqual(sorted(chair, table));
    expect(await search(only('color', 'green'))).toEqual([]);
    await call('DELETE', `${base}/entities/${table}/values/${attributes.name}/en/*/*`);
    expect(await search({ q: 'pine' })).toEqual([]);
    await call('DELETE', `${base}/entities/${table}`);
    expect(await search(only('color', 'red'))).toEqual([chair]);
  });

  it('ignores values of attributes the family does not have', async () => {
    await send('PATCH', `${base}/entity-types/${typeId}`, { base_group_ids: [] });
    expect(await search(only('color', 'red'))).toEqual([]);
  });
});

describe('facet counts', () => {
  it('counts records once, whatever their variants hold', async () => {
    expect(await facets(['status', 'category', attributes.color, attributes.sizes])).toEqual({
      status: { active: 1, draft: 1 },
      category: { [chairs]: 1, [armchairs]: 1 },
      [attributes.color]: { red: 1, blue: 1, green: 1 },
      [attributes.sizes]: { s: 1, m: 1 }
    });
  });

  it('counts each facet with every filter but its own', async () => {
    const result = await facets(['status', attributes.color, attributes.sizes], {
      status: 'active',
      ...only('color', 'red')
    });
    expect(result).toEqual({
      status: { active: 1 },
      [attributes.color]: { red: 1, blue: 1 },
      [attributes.sizes]: { s: 1, m: 1 }
    });
    expect(await facets([attributes.color, 'category'], { category_ids: [chairs] })).toEqual({
      [attributes.color]: { red: 1, blue: 1 },
      category: { [chairs]: 1, [armchairs]: 1 }
    });
  });

  it('counts within the channel', async () => {
    expect(await facets([attributes.color], { channel: 'web' })).toEqual({
      [attributes.color]: { red: 1, blue: 1 }
    });
  });
});

describe('category counts', () => {
  type Counts = {
    categories: { category_id: string; entity_type_id: string; count: number }[];
    uncategorized: { entity_type_id: string; count: number }[];
  };
  const countsOf = async (cookie = admin) => {
    const response = await call('GET', `${base}/category-trees/main/counts`, undefined, cookie);
    expect(response.status).toBe(200);
    const { categories, uncategorized } = (await response.json()) as Counts;
    return {
      categories: Object.fromEntries(categories.map(row => [row.category_id, row.count])),
      uncategorized: Object.fromEntries(uncategorized.map(row => [row.entity_type_id, row.count]))
    };
  };
  const uncategorized = { uncategorized_tree: 'main' };

  it('match the lists they open, and follow placements', async () => {
    expect(await countsOf()).toEqual({
      categories: { [chairs]: 1, [armchairs]: 1 },
      uncategorized: { [typeId]: 1 }
    });
    expect(await search(uncategorized)).toEqual([table]);

    await send('POST', `${base}/entities/${table}/categories`, { category_id: chairs });
    // In both the category and the one below it, the chair still counts once
    await send('POST', `${base}/entities/${chair}/categories`, { category_id: chairs });
    expect(await countsOf()).toEqual({
      categories: { [chairs]: 2, [armchairs]: 1 },
      uncategorized: { [typeId]: 0 }
    });
    expect(await search({ category_ids: [chairs] })).toEqual(sorted(chair, table));
    expect(await search(uncategorized)).toEqual([]);
  });

  it('leaves the filter out of the category facet, and matches nothing for an unknown tree', async () => {
    expect(await facets(['category', 'status'], uncategorized)).toEqual({
      category: { [chairs]: 1, [armchairs]: 1 },
      status: { draft: 1 }
    });
    expect(await search({ uncategorized_tree: 'gone' })).toEqual([]);
  });

  it('counts only what a limited user can view', async () => {
    const cookie = await userWith('counter', { catalogs: ['shop'] });
    const { uncategorized: none } = await countsOf(cookie);
    expect(none).toEqual({ [typeId]: 0 });
    expect(await search(uncategorized, cookie)).toEqual([]);
  });

  it('leaves out types that cannot be categorized, and imported taxonomies', async () => {
    const brand = (await send('POST', `${base}/entity-types`, { code: 'brand', label: 'Brand' }))
      .id;
    await send('POST', `${base}/entities`, { entity_type_id: brand });
    expect((await countsOf()).uncategorized).toEqual({ [typeId]: 1 });
    await send('POST', `${base}/category-trees`, {
      code: 'google',
      label: 'Google',
      source: 'google'
    });
    expect((await call('GET', `${base}/category-trees/google/counts`)).status).toBe(400);
  });
});

describe('types that cannot be categorized', () => {
  it('keep the setting on while records are placed', async () => {
    const setting = (can_be_categorized: boolean) =>
      call('PATCH', `${base}/entity-types/${typeId}`, { can_be_categorized });
    const refused = await setting(false);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { message: string }).message).toMatch(/^1 record /);

    await send('DELETE', `${base}/entities/${variant}/categories/${armchairs}`);
    expect((await setting(false)).status).toBe(200);
    expect(
      (await call('POST', `${base}/entities/${table}/categories`, { category_id: chairs })).status
    ).toBe(409);

    // Going back to when the variant was placed would place it again
    const { items } = await send<{ items: { sequence: number }[] }>(
      'GET',
      `${base}/entities/${variant}/history`
    );
    const placedAt = Math.min(...items.map(item => item.sequence));
    const restored = await call('POST', `${base}/entities/${variant}/history/${placedAt}/restore`);
    expect(restored.status, await restored.clone().text()).toBe(400);
    expect(await db.categories.listForEntity('default', variant)).toEqual([]);
  });

  it('refuse proposals and import columns that would place their records', async () => {
    const brand = await send<{ id: string; default_family_id: string }>(
      'POST',
      `${base}/entity-types`,
      { code: 'brand', label: 'Brand' }
    );
    const record = (await send('POST', `${base}/entities`, { entity_type_id: brand.id })).id;
    const preview = await call('POST', `${base}/entities/${record}/edit-preview`, {
      structural_changes: [{ kind: 'category.add', entity_id: record, category_id: chairs }]
    });
    expect(preview.status).toBe(409);

    const mapping = (type: { id: string; default_family_id: string }) => ({
      match: { column: 'sku', system: 'sku' },
      columns: [{ kind: 'category' as const, column: 'category', tree_code: 'main' }],
      create: { entity_type_id: type.id, family_id: type.default_family_id, catalog_codes: [] }
    });
    await expect(checkMapping(db, 'default', mapping(brand))).rejects.toThrow(
      'cannot be placed in categories'
    );
  });
});

describe('limited users', () => {
  it('match and count only records in their catalogs', async () => {
    const cookie = await userWith('shop', { catalogs: ['shop'] });
    expect(await search(only('color', 'green'), cookie)).toEqual([]);
    expect(await facets([attributes.color], {}, cookie)).toEqual({
      [attributes.color]: { red: 1, blue: 1 }
    });
  });

  it('cannot ask about another locale or match its values', async () => {
    const cookie = await userWith('swede', { locales: ['sv-SE'] });
    expect(await search(only('name', 'Ekstol'), cookie)).toEqual([chair]);
    expect(await search(only('name', 'Oak chair'), cookie)).toEqual([]);
    const response = await call(
      'GET',
      `${base}/entities/search?entity_type_id=${typeId}&locale=en`,
      undefined,
      cookie
    );
    expect(response.status).toBe(403);
  });

  it('match and count only attributes of their groups', async () => {
    const other = (await send('POST', `${base}/attribute-groups`, { code: 'o', label: 'O' })).id;
    await send('PATCH', `${base}/attributes/${attributes.color}`, { group_ids: [group, other] });
    const cookie = await userWith('grouped', { attribute_groups: [other] });
    expect(await search(only('color', 'red'), cookie)).toEqual([chair]);
    expect(await search(only('sizes', 'm'), cookie)).toEqual([]);
    expect(await search({ q: 'oak' }, cookie)).toEqual([]);
    expect(await facets([attributes.color, attributes.sizes], {}, cookie)).toEqual({
      [attributes.color]: { red: 1, blue: 1, green: 1 }
    });
  });
});

describe('other reads with the same filters', () => {
  it('pages records and their variants, and needs root_matches', async () => {
    const query = queryOf({ entity_type_id: typeId, ...only('color', 'red') });
    expect((await call('GET', `${base}/records?${query}`)).status).toBe(400);
    const { items } = await send<{ items: { id: string }[] }>(
      'GET',
      `${base}/records?root_matches=true&${query}`
    );
    expect(items.map(item => item.id).toSorted()).toEqual(sorted(chair, variant));
  });

  it('keeps them in a saved view', async () => {
    const query = { channel: 'web', category_ids: [chairs], ...only('color', 'red') };
    const view = await send<{ query: unknown }>('POST', `${base}/saved-views`, {
      name: 'Red chairs',
      entity_type_id: typeId,
      query
    });
    expect(view.query).toEqual(query);
  });
});

describe('relation facets', () => {
  it('counts the records per referenced record and names them by title', async () => {
    const brandType = (
      await send('POST', `${base}/entity-types`, {
        code: 'brand',
        label: 'Brand',
        base_group_ids: [group]
      })
    ).id;
    const brand = async (name: string) => {
      const id = (await send('POST', `${base}/entities`, { entity_type_id: brandType })).id;
      await put(id, attributes.name, name, 'en');
      return id;
    };
    const nordic = await brand('Nordic');
    const attribute = (
      await send('POST', `${base}/attributes`, {
        code: 'brand',
        label: 'Brand',
        type: 'entity_reference',
        group_ids: [group],
        config: { entity_types: ['brand'], multiple: false }
      })
    ).id;
    await put(chair, attribute, nordic);
    await put(table, attribute, nordic);

    const response = await call(
      'GET',
      `${base}/entities/facets?${queryOf({ entity_type_id: typeId, facet_ids: attribute })}`
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      facets: { [attribute]: [{ value: nordic, count: 2, label: 'Nordic' }] }
    });
    expect(
      await search({ attribute_filters: [{ attribute_id: attribute, values: [nordic] }] })
    ).toEqual(sorted(chair, table));
  });
});

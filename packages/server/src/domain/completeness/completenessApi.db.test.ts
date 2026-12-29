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
let cookie: string;
let model: string;
let size: string;
let typeId: string;
let familyId: string;
let name: string;
let sku: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

// Values are only accepted for attributes of the family, so one base group holds them all
let allGroup: string;

const attribute = async (body: Record<string, unknown>) =>
  (
    (await (
      await call('POST', `${base}/attributes`, {
        group_ids: [allGroup],
        ...body
      })
    ).json()) as { id: string }
  ).id;

const path = (entity: string, attributeId: string, locale = '*', channel = '*') =>
  `${base}/entities/${entity}/values/${attributeId}/${locale}/*/${channel}`;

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

  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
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
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  typeId = randomUUID();
  familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  allGroup = randomUUID();
  await db.attributes.createGroup({
    id: allGroup,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [allGroup]);
  const entity = async (parent: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  model = await entity(null);
  size = await entity(model);

  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true,
    scopable: true
  });
  sku = await attribute({
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {}
  });
});

afterEach(() => db.core.close());

type Cell = {
  channel: string;
  locale: string;
  required: number;
  filled: number;
  score: number;
  missing: string[];
};

const require = (attributes: string[]) =>
  call('PUT', `${base}/entity-types/${typeId}/requirements`, {
    requirements: attributes.map(attribute_id => ({
      channel: 'web',
      attribute_id
    }))
  });

const cells = async (entity: string) =>
  (
    (await (await call('GET', `${base}/entities/${entity}/completeness`)).json()) as {
      cells: Cell[];
    }
  ).cells;

const search = async (query: string) =>
  (await (
    await call('GET', `${base}/entities/search?entity_type_id=${typeId}&${query}`)
  ).json()) as {
    total: number;
    items: { entity: { id: string }; completeness?: number }[];
  };

describe('completeness API', () => {
  it('scores each locale of a channel and lists what is missing', async () => {
    await require([name, sku]);
    expect(await cells(model)).toEqual(
      [
        {
          channel: 'web',
          locale: 'en',
          required: 2,
          filled: 0,
          score: 0,
          missing: [name, sku].toSorted()
        },
        {
          channel: 'web',
          locale: 'sv-SE',
          required: 2,
          filled: 0,
          score: 0,
          missing: [name, sku].toSorted()
        }
      ].map(cell =>
        expect.objectContaining({
          ...cell,
          missing: expect.arrayContaining(cell.missing)
        })
      )
    );

    await call('PUT', path(model, sku), { value: 'A-1' });
    await call('PUT', path(model, name, 'en', 'web'), { value: 'Chair' });

    const scored = await cells(model);
    expect(scored.map(c => [c.locale, c.filled, c.score, c.missing])).toEqual([
      ['en', 2, 100, []],
      ['sv-SE', 1, 50, [name]]
    ]);
  });

  it('does not count a locale fallback as filled', async () => {
    await require([name]);
    // sv-SE falls back to en, which has the value
    await call('PUT', path(model, name, 'en', 'web'), { value: 'Chair' });
    const scored = await cells(model);
    expect(scored.find(c => c.locale === 'sv-SE')).toMatchObject({
      filled: 0,
      score: 0
    });
  });

  it('lets a variant count what it inherits from its parent', async () => {
    await require([sku]);
    expect((await cells(size))[0]).toMatchObject({ filled: 0 });
    await call('PUT', path(model, sku), { value: 'A-1' });
    expect((await cells(size))[0]).toMatchObject({ filled: 1, score: 100 });
  });

  it('scores every record of a variant tree in one call', async () => {
    await require([sku]);
    await call('PUT', path(model, sku), { value: 'A-1' });
    const response = await call('GET', `${base}/entities/${size}/tree/completeness`);
    expect(response.status).toBe(200);
    const { items } = (await response.json()) as {
      items: { id: string; cells: { score: number; filled: number }[] }[];
    };
    expect(items.map(item => item.id).toSorted()).toEqual([model, size].toSorted());
    expect(items.find(item => item.id === size)?.cells[0]).toMatchObject({ filled: 1, score: 100 });
    expect(items.find(item => item.id === size)?.cells[0]).not.toHaveProperty('missing');
  });

  it('rescores when the requirements or the channel locales change', async () => {
    await call('PUT', path(model, sku), { value: 'A-1' });
    await require([sku]);
    expect((await cells(model)).map(c => c.score)).toEqual([100, 100]);
    await require([sku, name]);
    expect((await cells(model)).map(c => c.score)).toEqual([50, 50]);
    await call('PATCH', `${base}/channels/web`, { locale_codes: ['en'] });
    expect((await cells(model)).map(c => c.locale)).toEqual(['en']);
  });

  it('filters the product list and returns the score', async () => {
    await require([sku]);
    const other = (
      (await (
        await call('POST', `${base}/entities`, {
          entity_type_id: typeId,
          family_id: familyId
        })
      ).json()) as { id: string }
    ).id;
    await call('PUT', path(model, sku), { value: 'A-1' });

    const all = await search('completeness_channel=web&completeness_locale=en');
    expect(all.items.map(i => [i.entity.id, i.completeness]).toSorted()).toEqual(
      [
        [model, 100],
        [other, 0]
      ].toSorted()
    );
    const incomplete = await search(
      'completeness_channel=web&completeness_locale=en&completeness_max=99'
    );
    expect(incomplete.total).toBe(1);
    expect(incomplete.items[0]?.entity.id).toBe(other);
  });

  it('adds up completeness per channel and locale', async () => {
    await require([sku]);
    await call('PUT', path(model, sku), { value: 'A-1' });
    const response = await call('GET', `${base}/completeness?entity_type_id=${typeId}`);
    const { cells: overview } = (await response.json()) as {
      cells: {
        channel: string;
        locale: string;
        entities: number;
        complete: number;
        score: number;
      }[];
    };
    // The root and its variant both count; the variant inherits the value
    expect(overview).toEqual([
      expect.objectContaining({
        channel: 'web',
        locale: 'en',
        entities: 2,
        complete: 2,
        score: 100
      }),
      expect.objectContaining({
        channel: 'web',
        locale: 'sv-SE',
        entities: 2,
        complete: 2,
        score: 100
      })
    ]);
  });

  it('scores a channel in the locales of the catalog it follows', async () => {
    await require([name]);
    const locales = async () => (await cells(model)).map(cell => cell.locale);
    const catalog = `${base}/catalogs/nordic`;
    await call('POST', `${base}/catalogs`, {
      code: 'nordic',
      label: 'Nordic',
      locale_codes: ['en', 'sv-SE']
    });
    await call('POST', `${base}/entities/${model}/catalogs`, { catalog_code: 'nordic' });
    await call('PATCH', `${base}/channels/web`, { catalog_code: 'nordic' });
    // Its own locales are not those of the catalog
    await call('PATCH', catalog, { locale_codes: ['sv-SE'] });
    expect(await locales()).toEqual(['en', 'sv-SE']);
    await call('PATCH', `${base}/channels/web`, { locale_codes: null });
    expect(await locales()).toEqual(['sv-SE']);
    await call('PATCH', catalog, { locale_codes: ['en'] });
    expect(await locales()).toEqual(['en']);
    const response = await call('GET', `${base}/completeness?entity_type_id=${typeId}`);
    const overview = (await response.json()) as { cells: Cell[] };
    expect(overview.cells.map(cell => cell.locale)).toEqual(['en']);
  });

  it('adds up completeness per family', async () => {
    await require([sku]);
    const response = await call('GET', `${base}/completeness/families`);
    expect(response.status).toBe(200);
    const { cells: overview } = (await response.json()) as {
      cells: {
        entity_type_id: string;
        family_id: string;
        locale: string;
        entities: number;
        score: number;
      }[];
    };
    expect(overview).toEqual([
      expect.objectContaining({
        entity_type_id: typeId,
        family_id: familyId,
        locale: 'en',
        entities: 2,
        score: 0
      }),
      expect.objectContaining({
        entity_type_id: typeId,
        family_id: familyId,
        locale: 'sv-SE',
        entities: 2,
        score: 0
      })
    ]);
  });

  it('adds up completeness per category, counting a record in the categories above its own', async () => {
    await require([sku]);
    const created = async (url: string, body: unknown) =>
      ((await (await call('POST', url, body)).json()) as { id: string }).id;
    await call('POST', `${base}/category-trees`, { code: 'main', label: 'Main', kind: 'master' });
    const outdoor = await created(`${base}/category-trees/main/categories`, {
      code: 'outdoor',
      label: 'Outdoor'
    });
    const jackets = await created(`${base}/category-trees/main/categories`, {
      code: 'jackets',
      label: 'Jackets',
      parent_id: outdoor
    });
    await call('POST', `${base}/entities/${model}/categories`, { category_id: jackets });

    const response = await call('GET', `${base}/completeness/categories`);
    expect(response.status).toBe(200);
    const { cells } = (await response.json()) as {
      cells: { category_id: string; locale: string; entities: number }[];
    };
    // Only the root is placed, so the category and the one above it each count it once
    expect(
      cells
        .filter(cell => cell.locale === 'en')
        .map(cell => [cell.category_id, cell.entities])
        .toSorted()
    ).toEqual(
      [
        [jackets, 1],
        [outdoor, 1]
      ].toSorted()
    );
  });
});

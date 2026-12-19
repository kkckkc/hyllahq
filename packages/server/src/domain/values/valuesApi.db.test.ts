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
import { setValue } from './valueService';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let model: string;
let size: string;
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

  const typeId = randomUUID();
  const familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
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

describe('values API', () => {
  it('stores the locale and channel flags of an attribute', async () => {
    const list = await (await call('GET', `${base}/attributes`)).json();
    expect(list).toMatchObject([
      { code: 'name', localizable: true, scopable: true },
      { code: 'sku', localizable: false, scopable: false }
    ]);
  });

  it('writes and reads values by attribute, locale and channel', async () => {
    expect((await call('PUT', path(model, name, 'en'), { value: 'Chair' })).status).toBe(200);
    await call('PUT', path(model, name, 'sv-SE'), { value: 'Stol' });
    await call('PUT', path(model, name, 'sv-SE', 'web'), {
      value: 'Stol på nätet'
    });

    const get = async (locale: string, channel: string) =>
      (await call('GET', path(size, name, locale, channel))).json();

    // The variant inherits from its parent, falling back from sv-SE to en
    expect(await get('sv-SE', 'web')).toMatchObject({
      value: 'Stol på nätet',
      from: { entity_id: model, locale: 'sv-SE', channel: 'web', source: 'ui' }
    });
    expect(await get('sv-SE', '*')).toMatchObject({ value: 'Stol' });
    expect(await get('en', 'web')).toMatchObject({ value: 'Chair' });

    const list = await (
      await call('GET', `${base}/entities/${size}/values?locale=sv-SE&channel=*`)
    ).json();
    expect(list).toMatchObject([{ attribute_id: name, value: 'Stol' }]);

    const candidates = await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json();
    expect(candidates).toHaveLength(3);
    expect(candidates).toContainEqual(
      expect.objectContaining({
        locale: 'sv-SE',
        channel: 'web',
        value: 'Stol på nätet'
      })
    );
  });

  it('addresses values that are not scoped with * and never null', async () => {
    await call('PUT', path(model, name), { value: 'Unscoped' });
    expect(await (await call('GET', path(model, name, 'sv-SE', 'web'))).json()).toMatchObject({
      value: 'Unscoped',
      from: { locale: '*', channel: '*' }
    });
    expect((await call('PUT', path(model, name, 'null', '*'), { value: 'x' })).status).toBe(400);
  });

  it('refuses scopes the attribute does not declare, and unknown ones', async () => {
    const wrongLocale = await call('PUT', path(model, sku, 'en'), {
      value: 'x'
    });
    expect(wrongLocale.status).toBe(400);
    expect(await wrongLocale.json()).toMatchObject({
      message: expect.stringMatching(/locale/)
    });
    expect((await call('PUT', path(model, sku, '*', 'web'), { value: 'x' })).status).toBe(400);
    expect((await call('PUT', path(model, name, 'de'), { value: 'x' })).status).toBe(400);
    expect((await call('PUT', path(model, sku), { value: 'ok' })).status).toBe(200);
  });

  it('removes a value and falls back to what is left', async () => {
    await call('PUT', path(model, name, 'en'), { value: 'Chair' });
    await call('PUT', path(model, name, 'sv-SE'), { value: 'Stol' });
    expect((await call('DELETE', path(model, name, 'sv-SE'))).status).toBe(200);
    expect(await (await call('GET', path(model, name, 'sv-SE'))).json()).toMatchObject({
      value: 'Chair'
    });
    expect((await call('DELETE', path(model, name, 'sv-SE'))).status).toBe(404);
  });

  it('locks the flags once the attribute has values', async () => {
    await call('PUT', path(model, name, 'en'), { value: 'Chair' });
    const change = await call('PATCH', `${base}/attributes/${name}`, {
      localizable: false
    });
    expect(change.status).toBe(400);
    // Attributes without values can still change
    const free = await call('PATCH', `${base}/attributes/${sku}`, {
      scopable: true
    });
    expect(free.status).toBe(200);
    expect(await free.json()).toMatchObject({ scopable: true });
  });

  describe('tables and entity references', () => {
    let brandType: string;
    let acme: string;
    let wool: string;
    let brand: string;
    let materials: string;
    let nutrition: string;

    const referenceEntity = async (code: string, label: string) => {
      const typeId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code,
        label,
        plugin: null,
        sort_order: 1,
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
      return { typeId, familyId };
    };

    const createEntity = async (
      type: { typeId: string; familyId: string },
      status: 'draft' | 'active' | 'archived' = 'active'
    ) => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: type.typeId,
        family_id: type.familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status,
        created_at: now,
        updated_at: now
      });
      return id;
    };

    beforeEach(async () => {
      const brands = await referenceEntity('brand', 'Brand');
      const materialTypes = await referenceEntity('material', 'Material');
      brandType = brands.typeId;
      acme = await createEntity(brands);
      wool = await createEntity(materialTypes);
      brand = await attribute({
        code: 'brand_ref',
        label: 'Brand',
        type: 'entity_reference',
        config: { entity_types: ['brand'] }
      });
      materials = await attribute({
        code: 'made_of',
        label: 'Made of',
        type: 'entity_reference',
        config: { entity_types: ['material'], multiple: true }
      });
      nutrition = await attribute({
        code: 'nutrition',
        label: 'Nutrition',
        type: 'table',
        config: {
          columns: [
            {
              code: 'nutrient',
              label: 'Nutrient',
              kind: 'text',
              required: true
            },
            { code: 'amount', label: 'Amount', kind: 'decimal' }
          ]
        }
      });
    });

    it('links to an entity of an allowed type', async () => {
      expect((await call('PUT', path(model, brand), { value: acme })).status).toBe(200);
      expect(await (await call('GET', path(size, brand))).json()).toMatchObject({ value: acme });
      expect((await call('PUT', path(model, materials), { value: [wool] })).status).toBe(200);
    });

    it('refuses missing entities and entities of another type', async () => {
      expect((await call('PUT', path(model, brand), { value: randomUUID() })).status).toBe(400);
      const wrong = await call('PUT', path(model, brand), { value: wool });
      expect(wrong.status).toBe(400);
      expect(await wrong.json()).toMatchObject({
        message: expect.stringMatching(/material/)
      });
      expect((await call('PUT', path(model, brand), { value: model })).status).toBe(400);
    });

    it('refuses to newly link an archived entity but keeps an existing link', async () => {
      const archived = await createEntity(
        {
          typeId: brandType,
          familyId: (await db.entities.listFamilies('default', brandType))[0]!.id
        },
        'archived'
      );
      expect((await call('PUT', path(model, brand), { value: archived })).status).toBe(400);

      await call('PUT', path(model, brand), { value: acme });
      await db.entities.updateEntity({
        id: acme,
        workspace_id: 'default',
        family_id: (await db.entities.getEntity('default', acme))!.family_id,
        parent_id: null,
        axis_key: null,
        status: 'archived',
        updated_at: now
      });
      expect((await call('PUT', path(model, brand), { value: acme })).status).toBe(200);
    });

    it('validates attribute settings', async () => {
      const unknown = await call('POST', `${base}/attributes`, {
        code: 'ghost',
        label: 'Ghost',
        type: 'entity_reference',
        config: { entity_types: ['nope'] }
      });
      expect(unknown.status).toBe(400);
      const duplicate = await call('POST', `${base}/attributes`, {
        code: 'dup',
        label: 'Dup',
        type: 'table',
        config: {
          columns: [
            { code: 'a', label: 'A', kind: 'text' },
            { code: 'a', label: 'A', kind: 'text' }
          ]
        }
      });
      expect(duplicate.status).toBe(400);
      const noOptions = await call('POST', `${base}/attributes`, {
        code: 'nope',
        label: 'Nope',
        type: 'table',
        config: { columns: [{ code: 'a', label: 'A', kind: 'select' }] }
      });
      expect(noOptions.status).toBe(400);
    });

    it('only adds table columns', async () => {
      const columns = [
        { code: 'nutrient', label: 'Nutrient', kind: 'text', required: true },
        { code: 'amount', label: 'Amount', kind: 'decimal', required: false }
      ];
      const patch = (next: unknown[]) =>
        call('PATCH', `${base}/attributes/${nutrition}`, {
          config: { columns: next }
        });
      expect(
        (await patch([...columns, { code: 'note', label: 'Note', kind: 'text' }])).status
      ).toBe(200);
      expect((await patch(columns.slice(0, 1))).status).toBe(400);
      expect((await patch([{ ...columns[0], kind: 'integer' }, columns[1]])).status).toBe(400);
    });

    it('stores table rows', async () => {
      const rows = [{ nutrient: 'Fat', amount: '3.5' }];
      expect((await call('PUT', path(model, nutrition), { value: rows })).status).toBe(200);
      expect(await (await call('GET', path(size, nutrition))).json()).toMatchObject({
        value: rows
      });
      expect(
        (
          await call('PUT', path(model, nutrition), {
            value: [{ amount: '1' }]
          })
        ).status
      ).toBe(400);
    });
  });
  describe('outdated translations', () => {
    const entityTypeId = async () =>
      (await db.entities.getEntity('default', model))!.entity_type_id;
    const outdatedPath = (entity: string, locale: string) => path(entity, name, locale, '*');
    const read = async (entity: string, locale: string) =>
      (await (await call('GET', outdatedPath(entity, locale))).json()) as {
        outdated: boolean;
        source_locale: string | null;
      };

    it('flags a translation when its source changes, and clears it on confirmation', async () => {
      await call('PUT', outdatedPath(model, 'en'), { value: 'Shirt' });
      await call('PUT', outdatedPath(model, 'sv-SE'), { value: 'Skjorta' });
      expect(await read(model, 'sv-SE')).toMatchObject({
        outdated: false,
        source_locale: 'en'
      });

      await call('PUT', outdatedPath(model, 'en'), { value: 'Blouse' });
      expect(await read(model, 'sv-SE')).toMatchObject({
        outdated: true,
        source_locale: 'en'
      });
      expect((await read(model, 'en')).outdated).toBe(false);

      const search = async (locale: string) =>
        (
          (await (
            await call(
              'GET',
              `${base}/entities/search?entity_type_id=${await entityTypeId()}&outdated_locale=${locale}`
            )
          ).json()) as { total: number }
        ).total;
      expect(await search('sv-SE')).toBe(1);
      expect(await search('en')).toBe(0);

      expect((await call('POST', `${outdatedPath(model, 'sv-SE')}/mark-current`)).status).toBe(200);
      expect((await read(model, 'sv-SE')).outdated).toBe(false);
      expect(await search('sv-SE')).toBe(0);
    });

    it('does not flag a value without a source, and refuses a source of its own locale', async () => {
      await call('PUT', outdatedPath(model, 'sv-SE'), { value: 'Skjorta' });
      expect(await read(model, 'sv-SE')).toMatchObject({
        outdated: false,
        source_locale: null
      });
      expect(
        (
          await call('PUT', outdatedPath(model, 'sv-SE'), {
            value: 'Skjorta',
            source_locale: 'sv-SE'
          })
        ).status
      ).toBe(400);
    });
  });
});

describe('attribute ownership', () => {
  const fromErp = (entity: string, attributeId: string, value: unknown) =>
    setValue(
      db,
      { workspaceId: 'default' },
      { entityId: entity, attributeId, source: 'import:erp' },
      value
    );

  it('lets every source write by default, with values set by hand first', async () => {
    const list = (await (await call('GET', `${base}/attributes`)).json()) as {
      sources: string[];
    }[];
    expect(list.map(a => a.sources)).toEqual([
      ['ui', 'rule:*', '*'],
      ['ui', 'rule:*', '*']
    ]);
  });

  it('refuses a hand edit to an attribute the policy does not let the UI write', async () => {
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp']
    });
    const refused = await call('PUT', path(model, sku), { value: 'by hand' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      message: expect.stringMatching(/import:erp/)
    });

    await fromErp(model, sku, 'E-1');
    expect(await (await call('GET', path(model, sku))).json()).toMatchObject({
      value: 'E-1',
      from: { source: 'import:erp' }
    });
  });

  it('shows an upstream value overridden by hand as a conflict', async () => {
    await fromErp(model, sku, 'E-1');
    await call('PUT', path(model, sku), { value: 'by hand' });
    expect(await (await call('GET', path(model, sku))).json()).toMatchObject({
      value: 'by hand',
      conflicts: [{ source: 'import:erp', value: 'E-1' }]
    });
  });

  it('resolves and projects again when the precedence changes', async () => {
    await fromErp(model, sku, 'E-1');
    await call('PUT', path(model, sku), { value: 'by hand' });
    const change = await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp', 'ui']
    });
    expect(change.status).toBe(200);
    expect(await change.json()).toMatchObject({
      sources: ['import:erp', 'ui']
    });

    // The variant inherits what its parent resolves to
    expect(await (await call('GET', path(size, sku))).json()).toMatchObject({
      value: 'E-1',
      conflicts: [{ source: 'ui', value: 'by hand' }]
    });
    expect((await db.values.getResolved('default', model))?.[sku]).toEqual({
      '||': 'E-1'
    });
    expect((await db.values.getResolved('default', size))?.[sku]).toEqual({
      '||': 'E-1'
    });
  });

  it('keeps the values of a source the policy drops, without resolving them', async () => {
    await fromErp(model, sku, 'E-1');
    await call('PATCH', `${base}/attributes/${sku}`, { sources: ['ui'] });
    expect((await call('GET', path(model, sku))).status).toBe(404);
    const candidates = await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json();
    expect(candidates).toContainEqual(expect.objectContaining({ source: 'import:erp' }));
  });

  it('refuses a malformed policy', async () => {
    for (const sources of [[], ['ui', 'ui'], ['Import:ERP']]) {
      const change = await call('PATCH', `${base}/attributes/${sku}`, {
        sources
      });
      expect(change.status).toBe(400);
    }
  });
});

describe('source precedence', () => {
  const fromErp = (entity: string, attributeId: string, value: unknown) =>
    setValue(
      db,
      { workspaceId: 'default' },
      { entityId: entity, attributeId, source: 'import:erp' },
      value
    );
  const group = async (code: string, sources: string[] | null) => {
    const created = await call('POST', `${base}/attribute-groups`, {
      code,
      label: code,
      sources
    });
    expect(created.status).toBe(201);
    return ((await created.json()) as { id: string }).id;
  };
  const attributeOf = async (id: string) =>
    (await (await call('GET', `${base}/attributes/${id}`)).json()) as {
      sources: string[];
      own_sources: string[] | null;
      sources_from: { kind: string; code?: string };
    };

  it('inherits the precedence of a group, unless the attribute sets its own', async () => {
    const logistics = await group('logistics', ['import:erp', 'ui']);
    await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics]
    });
    expect(await attributeOf(sku)).toMatchObject({
      sources: ['import:erp', 'ui'],
      own_sources: null,
      sources_from: { kind: 'group', code: 'logistics' }
    });

    await fromErp(model, sku, 'E-1');
    await call('PUT', path(model, sku), { value: 'by hand' });
    expect(await (await call('GET', path(model, sku))).json()).toMatchObject({
      value: 'E-1'
    });

    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['ui', 'import:*']
    });
    expect(await attributeOf(sku)).toMatchObject({
      sources: ['ui', 'import:*'],
      own_sources: ['ui', 'import:*'],
      sources_from: { kind: 'attribute' }
    });
    expect(await (await call('GET', path(model, sku))).json()).toMatchObject({
      value: 'by hand'
    });

    // Back to inheriting
    await call('PATCH', `${base}/attributes/${sku}`, { sources: null });
    expect((await attributeOf(sku)).sources_from).toEqual({
      kind: 'group',
      group_id: logistics,
      code: 'logistics'
    });
  });

  it('enforces the precedence a group gives on writes', async () => {
    const logistics = await group('logistics', ['import:erp']);
    await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics]
    });
    expect((await call('PUT', path(model, sku), { value: 'by hand' })).status).toBe(403);
  });

  it('projects again when the precedence of a group changes, or the group goes', async () => {
    const logistics = await group('logistics', null);
    await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics]
    });
    await fromErp(model, sku, 'E-1');
    await call('PUT', path(model, sku), { value: 'by hand' });
    expect((await db.values.getResolved('default', size))?.[sku]).toEqual({
      '||': 'by hand'
    });

    const change = await call('PATCH', `${base}/attribute-groups/${logistics}`, {
      sources: ['import:erp', 'ui']
    });
    expect(change.status).toBe(200);
    expect(await change.json()).toMatchObject({
      sources: ['import:erp', 'ui']
    });
    expect((await db.values.getResolved('default', size))?.[sku]).toEqual({
      '||': 'E-1'
    });

    expect((await call('DELETE', `${base}/attribute-groups/${logistics}`)).status).toBe(200);
    expect((await db.values.getResolved('default', size))?.[sku]).toEqual({
      '||': 'by hand'
    });
    expect((await attributeOf(sku)).sources_from).toEqual({ kind: 'default' });
  });

  it('refuses an attribute that would inherit from two groups', async () => {
    const logistics = await group('logistics', ['import:erp', 'ui']);
    const marketing = await group('marketing', ['ui']);
    const plain = await group('plain', null);

    const joined = await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics, marketing]
    });
    expect(joined.status).toBe(400);
    expect(await joined.json()).toMatchObject({
      message: expect.stringMatching(/'logistics', 'marketing'/)
    });

    // With its own precedence it may be in both
    const own = await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics, marketing],
      sources: ['ui']
    });
    expect(own.status).toBe(200);
    expect((await call('PATCH', `${base}/attributes/${sku}`, { sources: null })).status).toBe(400);

    // A group that starts to set one is refused the same way
    await call('PATCH', `${base}/attributes/${name}`, {
      group_ids: [allGroup, logistics, plain]
    });
    const set = await call('PATCH', `${base}/attribute-groups/${plain}`, {
      sources: ['ui']
    });
    expect(set.status).toBe(400);
    expect(await set.json()).toMatchObject({
      message: expect.stringMatching(/'name'/)
    });

    const created = await call('POST', `${base}/attributes`, {
      code: 'colour',
      label: 'Colour',
      type: 'text',
      config: {},
      group_ids: [allGroup, logistics, marketing]
    });
    expect(created.status).toBe(400);
  });

  it('explains which candidate won and keeps the ones that lost', async () => {
    const logistics = await group('logistics', ['import:*', 'ui']);
    await call('PATCH', `${base}/attributes/${sku}`, {
      group_ids: [allGroup, logistics]
    });
    await setValue(
      db,
      { workspaceId: 'default', job: 'run-1' },
      { entityId: model, attributeId: sku, source: 'import:pim' },
      'P-1'
    );
    await fromErp(model, sku, 'E-1');
    await call('PUT', path(model, sku), { value: 'by hand' });

    const read = await (await call('GET', path(size, sku))).json();
    expect(read).toMatchObject({
      value: 'E-1',
      precedence: {
        policy: ['import:*', 'ui'],
        policy_from: { kind: 'group', group_id: logistics, code: 'logistics' },
        candidates: [
          {
            entity_id: model,
            source: 'import:erp',
            rank: 0,
            pattern: 'import:*',
            outcome: 'won'
          },
          {
            entity_id: model,
            source: 'import:pim',
            value: 'P-1',
            rank: 0,
            outcome: 'same_rank_by_name',
            provenance: { source: 'import:pim', job: 'run-1' }
          },
          {
            entity_id: model,
            source: 'ui',
            rank: 1,
            outcome: 'lower_precedence'
          }
        ]
      }
    });
    const list = await (
      await call('GET', `${base}/entities/${size}/values?locale=*&channel=*`)
    ).json();
    expect(list).toContainEqual(
      expect.objectContaining({
        precedence: expect.objectContaining({
          policy_from: {
            kind: 'group',
            group_id: logistics,
            code: 'logistics'
          }
        })
      })
    );

    // Resolution chose; nothing that lost is gone
    const candidates = await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json();
    expect(candidates.map((candidate: { source: string }) => candidate.source).toSorted()).toEqual([
      'import:erp',
      'import:pim',
      'ui'
    ]);
  });
});

describe('value provenance', () => {
  type Provenance = {
    source: string;
    actor: { id: string; name: string } | null;
    token: { id: string; name: string } | null;
    job: string | null;
    raw_ref: string | null;
    updated_at: string;
  };
  const read = async (entity: string, attributeId: string) =>
    (await (await call('GET', path(entity, attributeId))).json()) as {
      provenance: Provenance;
      conflicts: { source: string; provenance: Provenance }[];
    };

  it('records who set a value by hand and when', async () => {
    const before = Date.now();
    await call('PUT', path(model, sku), { value: 'S-1' });
    const { provenance } = await read(model, sku);
    const admin = await db.auth.getUserByUsername('admin');
    expect(provenance).toMatchObject({
      source: 'ui',
      actor: { id: admin!.id, name: admin!.display_name },
      token: null,
      job: null,
      raw_ref: null
    });
    expect(Date.parse(provenance.updated_at)).toBeGreaterThanOrEqual(before - 1000);
  });

  it('records the API token a value was written through', async () => {
    const created = (await (
      await call('POST', '/auth/tokens', {
        name: 'Feed',
        workspace: 'default',
        capabilities: ['workspace.view', 'data.view', 'data.edit']
      })
    ).json()) as { id: string; token: string };
    const written = await app.request(`/api${path(model, sku)}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${created.token}`
      },
      body: JSON.stringify({ value: 'S-2' })
    });
    expect(written.status).toBe(200);
    expect(await written.json()).toMatchObject({
      provenance: { source: 'ui', token: { id: created.id, name: 'Feed' } }
    });
    const [changeSet] = (await db.values.listChangeSets('default')).slice(-1);
    expect(changeSet).toMatchObject({ source: 'api-token', token: created.id });
  });

  it('describes only the latest write, never a mix with the one before', async () => {
    await setValue(
      db,
      {
        workspaceId: 'default',
        actor: 'importer',
        job: 'run-1',
        rawRef: 'a.csv, row 2'
      },
      { entityId: model, attributeId: sku, source: 'ui' },
      'S-1'
    );
    await call('PUT', path(model, sku), { value: 'S-2' });
    expect((await read(model, sku)).provenance).toMatchObject({
      job: null,
      raw_ref: null
    });
  });

  it('gives each conflicting source its own provenance', async () => {
    await setValue(
      db,
      {
        workspaceId: 'default',
        job: 'run-1',
        rawRef: "erp.csv, row 2, column 'SKU'"
      },
      { entityId: model, attributeId: sku, source: 'import:erp' },
      'E-1'
    );
    await call('PUT', path(model, sku), { value: 'by hand' });
    const value = await read(model, sku);
    expect(value.provenance).toMatchObject({ source: 'ui', job: null });
    expect(value.conflicts).toEqual([
      expect.objectContaining({
        source: 'import:erp',
        provenance: expect.objectContaining({
          source: 'import:erp',
          actor: null,
          job: 'run-1',
          raw_ref: "erp.csv, row 2, column 'SKU'"
        })
      })
    ]);
  });

  it('lists the provenance of every candidate', async () => {
    await setValue(
      db,
      { workspaceId: 'default', job: 'run-1' },
      { entityId: model, attributeId: sku, source: 'import:erp' },
      'E-1'
    );
    const candidates = await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json();
    expect(candidates).toContainEqual(
      expect.objectContaining({
        source: 'import:erp',
        provenance: expect.objectContaining({ job: 'run-1', actor: null })
      })
    );
  });
});

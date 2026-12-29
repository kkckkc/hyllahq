import type { FamilyCondition } from '@hyllahq/api-types/recordFilter';
import type { ModelDocument, ModelImportReport } from '@hyllahq/api-types/modelTransferContract';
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
import { reconcileWorkspace } from '../categories/smartCategories';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;

type Report = ModelImportReport & { applied: boolean };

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

/** A request that has to succeed; returns the body. */
const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
};

const post = <T = { id: string }>(workspace: string, path: string, body: unknown) =>
  send<T>('POST', `/workspaces/${workspace}${path}`, body);

const exportOf = (workspace: string) =>
  send<ModelDocument>('GET', `/workspaces/${workspace}/model`);

const preview = (workspace: string, document: ModelDocument, remove = false) =>
  send<ModelImportReport>('POST', `/workspaces/${workspace}/model/preview`, { document, remove });

/** Previews and then applies what was previewed. */
const apply = async (
  workspace: string,
  document: ModelDocument,
  options: { remove?: boolean; discard_values?: boolean } = {}
) => {
  const { plan_hash } = await preview(workspace, document, options.remove);
  return send<Report>('POST', `/workspaces/${workspace}/model/apply`, {
    document,
    plan_hash,
    ...options
  });
};

/** A workspace with something in every part of its model. */
const buildModel = async (workspace: string) => {
  await post(workspace, '/catalogs', { code: 'retail', label: 'Retail' });
  await post(workspace, '/locales', { code: 'en', label: 'English' });
  await post(workspace, '/locales', {
    code: 'sv-SE',
    label: 'Swedish',
    fallback_code: 'en',
    review_translations: true
  });

  const type = await post(workspace, '/entity-types', {
    code: 'product',
    label: 'Product',
    icon: 'box',
    can_be_categorized: true,
    identifier_types: [{ code: 'erp', label: 'ERP', format: 'text' }]
  });
  const family = await post(workspace, `/entity-types/${type.id}/families`, {
    code: 'shirt',
    label: 'Shirt'
  });
  const group = await post(workspace, '/attribute-groups', { code: 'basics', label: 'Basics' });
  const local = await post(workspace, '/attribute-groups', {
    code: 'shirt_only',
    label: 'Shirt only',
    scope: { kind: 'family', id: family.id }
  });
  const attribute = (code: string, type: string, extra: Record<string, unknown> = {}) =>
    post(workspace, '/attributes', {
      code,
      label: code,
      type,
      config: {},
      group_ids: [group.id],
      ...extra
    });
  const name = await attribute('name', 'text', { localizable: true, key_attribute: true });
  const colour = await attribute('colour', 'select', {
    config: {
      options: [
        { code: 'red', label: 'Red' },
        { code: 'blue', label: 'Blue' }
      ]
    }
  });
  await attribute('fit', 'text', { group_ids: [local.id], sources: ['import:erp', 'ui'] });
  await attribute('brand', 'entity_reference', { config: { entity_types: ['product'] } });
  await send('PATCH', `/workspaces/${workspace}/entity-types/${type.id}`, {
    base_group_ids: [group.id]
  });
  await send('PATCH', `/workspaces/${workspace}/families/${family.id}`, { group_ids: [local.id] });
  await post(workspace, `/families/${family.id}/variant-definitions`, {
    code: 'by_colour',
    label: 'By colour',
    levels: [{ axes: [colour.id], attributes: [] }]
  });

  await post(workspace, '/category-trees', { code: 'web', label: 'Web' });
  const tops = await post(workspace, '/category-trees/web/categories', {
    code: 'tops',
    label: 'Tops'
  });
  await post(workspace, '/category-trees/web/categories', {
    code: 'tees',
    label: 'Tees',
    parent_id: tops.id
  });
  await post(workspace, '/category-trees/web/categories', {
    code: 'red',
    label: 'Red',
    criteria: {
      entity_type_id: type.id,
      record_filter: {
        match: 'all',
        conditions: [
          { field: 'family', op: 'any_of', values: [family.id] },
          { field: 'attribute', attribute_id: colour.id, op: 'any_of', values: ['red'] }
        ]
      }
    }
  });

  await post(workspace, '/asset-roles', { code: 'extra', label: 'Extra', kinds: ['image'] });
  await post(workspace, '/asset-roles', {
    code: 'hero',
    label: 'Hero',
    kinds: ['image'],
    single: true,
    demote_to: 'extra'
  });
  await post(workspace, '/channels', {
    code: 'shop',
    label: 'Shop',
    catalog_code: 'retail',
    locale_codes: ['en', 'sv-SE'],
    category_trees: [{ tree_code: 'web', role: 'navigation' }],
    currency_codes: ['SEK'],
    attribute_mappings: [
      {
        attribute_id: name.id,
        target_field: 'title',
        value_map: { Tee: 'T-shirt' },
        locale_value_maps: { 'sv-SE': { Tee: 'T-tröja' } }
      }
    ],
    templates: [
      {
        target_field: 'headline',
        template: '{name}[ {colour}]',
        locale_templates: { 'sv-SE': '{colour} {name}' },
        limit: { max: 150, unit: 'bytes' }
      }
    ]
  });
  await send('PUT', `/workspaces/${workspace}/channels/shop/assets`, {
    video: 'link',
    document: 'file',
    renditions: [
      {
        code: 'large',
        format: 'webp',
        max_width: 2000,
        max_height: 2000,
        fit: 'inside',
        quality: 80
      }
    ],
    rules: [{ id: 'needs_main', type: 'min_count', role: 'hero', count: 1 }]
  });
  await send('PUT', `/workspaces/${workspace}/entity-types/${type.id}/requirements`, {
    requirements: [{ channel: 'shop', attribute_id: name.id }]
  });
  await send('PUT', `/workspaces/${workspace}/families/${family.id}/requirements`, {
    requirements: [{ channel: 'shop', attribute_id: colour.id }]
  });
  await post(workspace, '/relation-types', {
    code: 'accessory',
    label: 'Accessory',
    source_entity_types: ['product'],
    target_entity_types: ['product']
  });
  await post(workspace, `/entity-types/${type.id}/quality-criteria`, {
    criterion: {
      kind: 'text_length',
      channel: 'shop',
      weight: 2,
      config: { attribute_id: name.id, min: 3, unit: 'characters' }
    }
  });
  await post(workspace, '/quality/ignored-words', { locale: 'en', word: 'hylla' });
  await post(workspace, '/rules', {
    code: 'swedish_name',
    entity_type_id: type.id,
    rule: {
      name: 'Swedish name',
      enabled: true,
      family_ids: [family.id],
      conditions: [
        { operator: 'equals', attribute_id: colour.id, value: 'red' },
        { operator: 'is_not_empty', attribute_id: colour.id }
      ],
      target: { attribute_id: name.id, locales: ['sv-SE'], channels: ['*'] },
      action: {
        kind: 'copy',
        from: { attribute_id: name.id, locale: 'en', channel: '*' },
        mode: 'fill_empty'
      }
    }
  });
  await post(workspace, '/import-sources', {
    code: 'erp',
    name: 'ERP',
    match: { column: 'sku', system: 'erp' },
    columns: [{ column: 'name', attribute_id: name.id, locale: 'en' }],
    create: { entity_type_id: type.id, family_id: family.id, catalog_codes: ['retail'] }
  });
  await post(workspace, '/roles', {
    label: 'Translator',
    capabilities: ['workspace.view', 'data.view', 'data.edit']
  });
  return { type, family, group, name, colour };
};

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
  await send('POST', '/workspaces', { id: 'target', name: 'Target' });
});

afterEach(() => db.core.close());

describe('copying the model between workspaces', () => {
  it('imports everything into an empty workspace', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    expect(document.entity_types).toMatchObject([{ code: 'product', icon: 'box' }]);
    expect(document.locales).toMatchObject([
      { code: 'en', review_translations: false },
      { code: 'sv-SE', review_translations: true }
    ]);

    const planned = await preview('target', document);
    expect(planned.problems).toEqual([]);
    expect(planned.changes.every(change => change.action === 'add')).toBe(true);
    // A preview writes nothing
    expect(await exportOf('target')).toEqual(await exportOfEmpty());

    const report = await apply('target', document);
    expect(report).toMatchObject({ applied: true, problems: [] });
    expect(await exportOf('target')).toEqual(document);
    expect((await preview('target', document)).changes).toEqual([]);
  });

  it('carries a copy that names no language as one that follows the rule', async () => {
    const { type, group, name } = await buildModel('default');
    const summary = await post('default', '/attributes', {
      code: 'summary',
      label: 'Summary',
      type: 'text',
      config: {},
      localizable: true,
      group_ids: [group.id]
    });
    await post('default', '/rules', {
      code: 'summary',
      entity_type_id: type.id,
      rule: {
        name: 'Summary',
        enabled: true,
        family_ids: [],
        target: { attribute_id: summary.id, locales: ['en', 'sv-SE'], channels: ['*'] },
        action: { kind: 'copy', from: { attribute_id: name.id }, mode: 'fill_empty' }
      }
    });
    const document = await exportOf('default');
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    const { rules } = await exportOf('target');
    expect(rules!.find(rule => rule.code === 'summary')).toMatchObject({
      locales: ['en', 'sv-SE'],
      mode: 'fill_empty',
      actions: [{ kind: 'copy', attribute: 'summary', from: { attribute: 'name' } }]
    });
    expect((await preview('target', document)).changes).toEqual([]);
  });

  it('carries the currency a calculated rule writes', async () => {
    const { type, group } = await buildModel('default');
    const price = await post('default', '/attributes', {
      code: 'price',
      label: 'Price',
      type: 'price',
      config: { currencies: ['EUR'] },
      group_ids: [group.id]
    });
    const action = { kind: 'calculate', formula: '10 * 1.25', currency: 'EUR', mode: 'fill_empty' };
    await post('default', '/rules', {
      code: 'price',
      entity_type_id: type.id,
      rule: {
        name: 'Price',
        enabled: true,
        family_ids: [],
        target: { attribute_id: price.id, locales: ['*'], channels: ['*'] },
        action
      }
    });
    expect(await apply('target', await exportOf('default'))).toMatchObject({
      applied: true,
      problems: []
    });
    const { rules } = await exportOf('target');
    expect(rules!.find(rule => rule.code === 'price')).toMatchObject({
      mode: 'fill_empty',
      actions: [{ kind: 'calculate', attribute: 'price', formula: '10 * 1.25', currency: 'EUR' }]
    });
  });

  it('carries the template of a rule and the most it can hold', async () => {
    const { type, group } = await buildModel('default');
    const terms = await post('default', '/attributes', {
      code: 'terms',
      label: 'Search terms',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    const derive = {
      kind: 'derive',
      template: '{join(colour, " ")}',
      limit: { max: 250, unit: 'bytes' }
    };
    await post('default', '/rules', {
      code: 'terms',
      entity_type_id: type.id,
      rule: {
        name: 'Terms',
        enabled: true,
        record_filter: { match: 'all', conditions: [] },
        locales: ['*'],
        channels: ['*'],
        mode: 'overwrite',
        actions: [{ ...derive, attribute_id: terms.id }]
      }
    });
    const table = {
      kind: 'map',
      pairs: [
        { from: 'Red', to: 'Warm' },
        { from: 'Blue', to: 'Cold' }
      ],
      otherwise: 'Neutral'
    };
    const mood = await post('default', '/attributes', {
      code: 'mood',
      label: 'Mood',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    const slogan = await post('default', '/attributes', {
      code: 'slogan',
      label: 'Slogan',
      type: 'text',
      config: {},
      localizable: true,
      group_ids: [group.id]
    });
    const { locales: known } = await exportOf('default');
    const locale = known![0]!.code;
    const slogans = { kind: 'default', values: { [locale]: 'Always' } };
    await post('default', '/rules', {
      code: 'mood',
      entity_type_id: type.id,
      rule: {
        name: 'Mood',
        status: 'active',
        record_filter: { match: 'all', conditions: [] },
        locales: [locale],
        channels: ['*'],
        mode: 'overwrite',
        actions: [
          { ...table, from: { attribute_id: terms.id }, attribute_id: mood.id },
          { ...slogans, attribute_id: slogan.id }
        ]
      }
    });
    const document = await exportOf('default');
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    const { rules, channels } = await exportOf('target');
    expect(rules!.find(rule => rule.code === 'mood')).toMatchObject({
      actions: [
        { ...table, from: { attribute: 'terms' }, attribute: 'mood' },
        { ...slogans, attribute: 'slogan' }
      ]
    });
    expect(rules!.find(rule => rule.code === 'terms')).toMatchObject({
      mode: 'overwrite',
      actions: [{ ...derive, attribute: 'terms' }]
    });
    expect(channels!.find(channel => channel.code === 'shop')?.templates).toMatchObject([
      { target_field: 'headline', limit: { max: 150, unit: 'bytes' } }
    ]);
    expect((await preview('target', document)).changes).toEqual([]);
  });

  it('carries navigation placements and the category requirement, which older documents keep', async () => {
    await post('default', '/category-trees', { code: 'own', label: 'Own' });
    await post('default', '/category-trees', { code: 'site', label: 'Site' });
    const jackets = await post('default', '/category-trees/own/categories', {
      code: 'jackets',
      label: 'Jackets'
    });
    const targets = [];
    for (const code of ['men', 'women']) {
      targets.push(
        (await post('default', '/category-trees/site/categories', { code, label: code })).id
      );
    }
    await send('PUT', `/workspaces/default/categories/${jackets.id}/navigation-mappings/site`, {
      target_ids: targets
    });
    await post('default', '/channels', {
      code: 'shop',
      label: 'Shop',
      category_trees: [{ tree_code: 'site', role: 'navigation' }],
      requires_category: true
    });
    const document = await exportOf('default');
    expect(document.navigation_mappings).toEqual([
      { tree: 'own', category: 'jackets', target_tree: 'site', targets: ['men', 'women'] }
    ]);
    expect((await apply('target', document)).applied).toBe(true);
    const target = await exportOf('target');
    expect(target.navigation_mappings).toEqual(document.navigation_mappings);
    expect(target.channels![0]!.requires_category).toBe(true);
    delete document.navigation_mappings;
    delete document.channels![0]!.requires_category;
    expect((await preview('target', document)).changes).toEqual([]);
  });

  it('carries channel generation settings by attribute code and preserves settings omitted by older documents', async () => {
    await post('default', '/attributes', {
      code: 'title',
      label: 'Title',
      type: 'text',
      config: {},
      scopable: true,
      localizable: true
    });
    const generation = {
      tone: 'Friendly',
      title: { attribute: 'title', max_length: 60 },
      description: null,
      bullets: null
    };
    await post('default', '/channels', {
      code: 'shop',
      label: 'Shop',
      content_generation: generation
    });
    const document = await exportOf('default');
    expect(document.channels![0]!.content_generation).toEqual(generation);
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).channels![0]!.content_generation).toEqual(generation);
    delete document.channels![0]!.content_generation;
    expect((await preview('target', document)).changes).toEqual([]);
    document.channels![0]!.content_generation = null;
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).channels![0]!.content_generation).toBeNull();
  });

  it('preserves icons omitted by older documents and applies explicit changes', async () => {
    await post('target', '/entity-types', { code: 'brand', label: 'Brand', icon: 'tag' });
    const document = await exportOf('target');
    const brand = document.entity_types![0]!;
    delete brand.icon;
    expect((await preview('target', document)).changes).toEqual([]);

    brand.icon = 'layers';
    const report = await apply('target', document);
    expect(report.applied).toBe(true);
    expect(report.changes).toMatchObject([{ key: 'brand', fields: ['icon'] }]);
    expect((await exportOf('target')).entity_types).toMatchObject([{ icon: 'layers' }]);

    brand.icon = null;
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types).toMatchObject([{ icon: null }]);
  });

  it('carries the asset roles of types, and keeps them when older documents omit them', async () => {
    const asset_roles = [
      { role: 'main', kinds: null },
      { role: 'size_chart', kinds: ['document'] }
    ];
    await post('default', '/entity-types', { code: 'brand', label: 'Brand', asset_roles });
    const document = await exportOf('default');
    expect(document.entity_types).toMatchObject([{ asset_roles }]);
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types).toMatchObject([{ asset_roles }]);

    // The order of roles is no difference
    document.entity_types![0]!.asset_roles!.reverse();
    expect((await preview('target', document)).changes).toEqual([]);

    // A role that only the target has stays, unless removal is asked for
    await post('target', '/asset-roles', { code: 'logo', label: 'Logo', kinds: ['image'] });
    const [brand] = await db.entities.listEntityTypes('target');
    await db.entities.updateEntityType({
      id: brand!.id,
      workspace_id: 'target',
      asset_roles: [...brand!.asset_roles!, { role: 'logo', kinds: null }],
      updated_at: new Date()
    });
    expect((await preview('target', document)).changes).not.toContainEqual(
      expect.objectContaining({ section: 'entity_types' })
    );

    delete document.entity_types![0]!.asset_roles;
    expect((await preview('target', document)).changes).not.toContainEqual(
      expect.objectContaining({ section: 'entity_types' })
    );
    // A type made from an older document accepts none
    document.entity_types![0]!.code = 'maker';
    document.families = [];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types).toContainEqual(
      expect.objectContaining({ code: 'maker', asset_roles: [] })
    );
  });

  it('carries whether types can be categorized, and keeps it when older documents omit it', async () => {
    await post('default', '/entity-types', {
      code: 'brand',
      label: 'Brand',
      can_be_categorized: true
    });
    const document = await exportOf('default');
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types).toMatchObject([{ can_be_categorized: true }]);

    delete document.entity_types![0]!.can_be_categorized;
    expect((await preview('target', document)).changes).toEqual([]);

    document.entity_types![0]!.can_be_categorized = false;
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types).toMatchObject([{ can_be_categorized: false }]);
  });

  it('carries checks, which take the place of a rule that writes under the same code', async () => {
    const { type, family, colour } = await buildModel('default');
    const red = { field: 'attribute', attribute_id: colour.id, op: 'equals', value: 'red' };
    await post('default', '/rules', {
      code: 'red_only',
      entity_type_id: type.id,
      rule: {
        name: 'Red only',
        status: 'active',
        record_filter: { match: 'all', conditions: [] },
        locales: ['*'],
        channels: ['shop'],
        check: {
          requirement: {
            match: 'any',
            conditions: [red, { field: 'family', op: 'none_of', values: [family.id] }]
          },
          severity: 'warning',
          message: 'Only red'
        }
      }
    });
    const document = await exportOf('default');
    const check = document.rules!.find(rule => rule.code === 'red_only')!;
    expect(check).toMatchObject({
      actions: [],
      check: {
        severity: 'warning',
        message: 'Only red',
        requirement: { match: 'any', conditions: [{ attribute: 'colour' }, { field: 'family' }] }
      }
    });
    expect((await apply('target', document)).applied).toBe(true);
    const checkInTarget = async (code: string) =>
      (await exportOf('target')).rules!.find(rule => rule.code === code);
    expect(await checkInTarget('red_only')).toEqual(check);

    const others = document.rules!.filter(rule => rule.code !== 'swedish_name');
    document.rules = [...others, { ...check, code: 'swedish_name' }];
    expect((await apply('target', document)).applied).toBe(true);
    expect(await checkInTarget('swedish_name')).toMatchObject({ check: { message: 'Only red' } });
  });

  it('carries whether a rule proposes, which a document from before that leaves alone', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const [rule] = document.rules!;
    expect(rule!.output).toBe('write');
    document.rules = [{ ...rule!, output: 'propose' }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ output: 'propose' }]);

    const { output: _, ...older } = rule!;
    document.rules = [{ ...older, name: 'Renamed' }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([
      { name: 'Renamed', output: 'propose' }
    ]);
  });

  it('carries when a rule runs, which a document from before that leaves alone', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const [rule] = document.rules!;
    expect(rule!.runs).toBe('on_change');
    document.rules = [{ ...rule!, runs: 'nightly' }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ runs: 'nightly' }]);

    const { runs: _, ...older } = rule!;
    document.rules = [{ ...older, name: 'Renamed' }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ name: 'Renamed', runs: 'nightly' }]);
  });

  it('carries the catalogs of a default, which a document from before them leaves alone', async () => {
    const { type, group } = await buildModel('default');
    const terms = await post('default', '/attributes', {
      code: 'terms',
      label: 'Terms',
      type: 'text',
      config: {},
      scopable: true,
      group_ids: [group.id]
    });
    await post('default', '/rules', {
      code: 'returns',
      entity_type_id: type.id,
      rule: {
        name: 'Returns',
        status: 'active',
        record_filter: { match: 'all', conditions: [] },
        locales: ['*'],
        channels: ['*'],
        catalogs: ['retail'],
        mode: 'fill_empty',
        actions: [{ kind: 'default', attribute_id: terms.id, value: '30 days' }]
      }
    });
    const document = await exportOf('default');
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    const returns = async () =>
      (await exportOf('target')).rules!.find(({ code }) => code === 'returns');
    expect(await returns()).toMatchObject({ catalogs: ['retail'], channels: ['*'] });
    expect((await preview('target', document)).changes).toEqual([]);

    const older = document.rules!.map(({ catalogs: _left, ...rule }) => rule);
    expect((await preview('target', { ...document, rules: older })).changes).toEqual([]);
    const none = document.rules!.map(rule =>
      rule.code === 'returns' ? { ...rule, channels: ['shop'], catalogs: [] } : rule
    );
    expect(await apply('target', { ...document, rules: none })).toMatchObject({ applied: true });
    expect(await returns()).toMatchObject({ catalogs: [] });
  });

  it('removes a default together with its catalog, unless records are in it', async () => {
    const { type, group } = await buildModel('default');
    const before = await exportOf('default');
    await post('default', '/catalogs', { code: 'outlet', label: 'Outlet' });
    const terms = await post('default', '/attributes', {
      code: 'terms',
      label: 'Terms',
      type: 'text',
      config: {},
      scopable: true,
      group_ids: [group.id]
    });
    await post('default', '/rules', {
      code: 'returns',
      entity_type_id: type.id,
      rule: {
        name: 'Returns',
        status: 'active',
        record_filter: { match: 'all', conditions: [] },
        locales: ['*'],
        channels: ['*'],
        catalogs: ['outlet'],
        mode: 'fill_empty',
        actions: [{ kind: 'default', attribute_id: terms.id, value: '30 days' }]
      }
    });
    const { id } = await post('default', '/entities', {
      entity_type_id: type.id,
      values: [],
      catalog_codes: ['outlet']
    });
    const without = {
      ...(await exportOf('default')),
      rules: before.rules!,
      catalogs: before.catalogs!
    };
    expect(await apply('default', without, { remove: true })).toMatchObject({
      applied: false,
      problems: [{ section: 'catalogs', key: 'outlet' }]
    });
    expect((await exportOf('default')).rules).toHaveLength(before.rules!.length + 1);

    await send('DELETE', `/workspaces/default/entities/${id}`);
    expect(await apply('default', without, { remove: true })).toMatchObject({
      applied: true,
      problems: []
    });
  });

  it('carries whether a rule is paused, leaves drafts out, and reads documents from before', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const [rule] = document.rules!;
    expect(rule).toMatchObject({ status: 'active', enabled: true });
    expect((await apply('target', document)).applied).toBe(true);
    const [stored] = await db.rules.listRules('target');
    const removals = async () =>
      (await db.jobs.listRuns({ workspaceId: 'target', limit: 50, offset: 0 })).items.filter(
        ({ payload }) => payload['remove'] === true
      ).length;

    // Paused in the document, it keeps its values in the other workspace too
    document.rules = [{ ...rule!, status: 'paused', enabled: false }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ status: 'paused', enabled: false }]);
    expect(await removals()).toBe(0);

    // One from before says no more than that it is off, which it is
    const { status: _, ...older } = rule!;
    document.rules = [{ ...older, enabled: false }];
    expect((await preview('target', document)).changes).toEqual([]);

    document.rules = [older];
    expect((await apply('target', document)).applied).toBe(true);
    document.rules = [{ ...older, enabled: false }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ status: 'paused' }]);
    expect(await removals()).toBe(1);

    await db.rules.updateRule({ ...stored!, status: 'draft' });
    expect((await exportOf('target')).rules).toEqual([]);
  });

  it('carries the filters of rules, and reads documents from before them', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const [rule] = document.rules!;
    const { record_filter, ...rest } = rule!;
    const family = record_filter!.conditions[0] as FamilyCondition;
    expect(rest).not.toHaveProperty('families');
    expect(rest).not.toHaveProperty('conditions');
    expect(record_filter).toEqual({
      match: 'all',
      conditions: [
        { field: 'family', op: 'any_of', values: [expect.any(String)] },
        { field: 'attribute', attribute: 'colour', op: 'equals', value: 'red' },
        { field: 'attribute', attribute: 'colour', op: 'is_not_empty' }
      ]
    });
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toEqual([rule]);

    const conditions = [
      { operator: 'equals' as const, attribute: 'colour', value: 'red' },
      { operator: 'is_not_empty' as const, attribute: 'colour' }
    ];
    const families = family.values;
    // The same in the old form is no change, and neither is one from before conditions
    document.rules = [{ ...rest, families, conditions }];
    expect((await preview('target', document)).changes).toEqual([]);
    document.rules = [{ ...rest, families }];
    expect((await preview('target', document)).changes).toEqual([]);

    document.rules = [{ ...rest, families, conditions: [] }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([
      { record_filter: { match: 'all', conditions: [family] } }
    ]);

    // What the old form cannot say stays when the document does not speak of it
    const any = {
      match: 'any' as const,
      conditions: [
        { ...family, op: 'none_of' as const },
        { field: 'attribute' as const, attribute: 'colour', op: 'is_empty' as const }
      ]
    };
    document.rules = [{ ...rest, record_filter: any }];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).rules).toMatchObject([{ record_filter: any }]);
    document.rules = [{ ...rest, families }];
    expect((await preview('target', document)).changes).toEqual([]);
  });

  it('carries rules with several actions, and reads documents from before them', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const [rule] = document.rules!;
    const { locales, channels, mode, actions, ...rest } = rule!;
    expect(rest).not.toHaveProperty('target');
    expect((await apply('target', document)).applied).toBe(true);

    // The same in the old form is no change
    const { attribute, ...only } = actions![0]!;
    const target = { attribute, locales: locales!, channels: channels! };
    const action = only.kind === 'default' ? only : { ...only, mode: mode! };
    document.rules = [{ ...rest, target, action }];
    expect((await preview('target', document)).changes).toEqual([]);

    // Neither form is no rule
    document.rules = [rest];
    await expect(preview('target', document)).rejects.toThrow();
  });

  it('names a deleted family of a rule by its id, so that the rule does not get wider', async () => {
    await buildModel('default');
    const [stored] = await db.rules.listRules('default');
    const gone: FamilyCondition = { field: 'family', op: 'any_of', values: ['gone'] };
    await db.rules.updateRule({
      ...stored!,
      definition: { ...stored!.definition, record_filter: { match: 'all', conditions: [gone] } }
    });
    const document = await exportOf('default');
    expect(document.rules).toMatchObject([{ record_filter: { conditions: [gone] } }]);
    expect((await preview('target', document)).problems).toMatchObject([{ section: 'rules' }]);
  });

  it('carries identifier types, keeps those older documents omit and refuses to remove used ones', async () => {
    const erp = { code: 'erp', label: 'ERP', format: 'text' };
    const type = await post('target', '/entity-types', {
      code: 'brand',
      label: 'Brand',
      identifier_types: [erp]
    });
    const document = await exportOf('target');
    const brand = document.entity_types![0]!;
    expect(brand.identifier_types).toEqual([erp]);

    delete brand.identifier_types;
    expect((await preview('target', document)).changes).toEqual([]);

    brand.identifier_types = [
      { code: 'erp', label: 'ERP number', format: 'digits' },
      { code: 'gtin', label: 'GTIN', format: 'gtin' }
    ];
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types![0]!.identifier_types).toEqual(
      brand.identifier_types
    );

    const record = await post('target', '/entities', { entity_type_id: type.id });
    await send('POST', `/workspaces/target/entities/${record.id}/identifiers`, {
      system: 'erp',
      identifier: '1'
    });
    brand.identifier_types = [];
    const refused = await preview('target', document);
    expect(refused.problems).toMatchObject([{ section: 'entity_types', key: 'brand' }]);
    expect(refused.problems[0]!.message).toContain('in use on 1 record');
  });

  it('carries the primary identifier, also when the old attribute stops being unique', async () => {
    const attribute = (code: string) =>
      post('target', '/attributes', {
        code,
        label: code,
        type: 'text',
        config: { unique: true },
        group_ids: []
      });
    const sku = await attribute('sku');
    await attribute('article');
    const type = await post('target', '/entity-types', { code: 'brand', label: 'Brand' });
    await send('PUT', `/workspaces/target/entity-types/${type.id}/primary-identifier`, {
      primary_identifier: { kind: 'attribute', attribute_id: sku.id }
    });
    const document = await exportOf('target');
    const brand = document.entity_types![0]!;
    expect(brand.primary_identifier).toEqual({ kind: 'attribute', attribute: 'sku' });

    // Into a workspace that has none of it
    expect((await apply('default', document)).applied).toBe(true);
    const copied = (await exportOf('default')).entity_types!.find(({ code }) => code === 'brand');
    expect(copied?.primary_identifier).toEqual(brand.primary_identifier);

    delete brand.primary_identifier;
    expect((await preview('target', document)).changes).toEqual([]);

    brand.primary_identifier = { kind: 'attribute', attribute: 'article' };
    document.attributes!.find(({ code }) => code === 'sku')!.config = {};
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect((await exportOf('target')).entity_types![0]!.primary_identifier).toEqual(
      brand.primary_identifier
    );

    brand.primary_identifier = null;
    expect((await apply('target', document)).applied).toBe(true);
    expect((await exportOf('target')).entity_types![0]!.primary_identifier).toBeNull();
  });

  it('carries the title attribute, also when the old attribute is archived', async () => {
    const attribute = (code: string) =>
      post('target', '/attributes', { code, label: code, type: 'text', config: {}, group_ids: [] });
    const name = await attribute('name');
    await attribute('model');
    const type = await post('target', '/entity-types', { code: 'brand', label: 'Brand' });
    await send('PUT', `/workspaces/target/entity-types/${type.id}/title-attribute`, {
      title_attribute_id: name.id
    });
    const titleIn = async (workspace: string) =>
      (await exportOf(workspace)).entity_types!.find(({ code }) => code === 'brand')
        ?.title_attribute;
    const document = await exportOf('target');
    const brand = document.entity_types![0]!;
    expect(brand.title_attribute).toBe('name');

    expect((await apply('default', document)).applied).toBe(true);
    expect(await titleIn('default')).toBe('name');

    delete brand.title_attribute;
    expect((await preview('target', document)).changes).toEqual([]);

    brand.title_attribute = 'model';
    document.attributes!.find(({ code }) => code === 'name')!.archived = true;
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect(await titleIn('target')).toBe('model');

    brand.title_attribute = null;
    expect((await apply('target', document)).applied).toBe(true);
    expect(await titleIn('target')).toBeNull();
  });

  it('carries hidden attributes, also when a requirement moves with them', async () => {
    const group = await post('target', '/attribute-groups', { code: 'basic', label: 'Basic' });
    const attribute = (code: string) =>
      post('target', '/attributes', {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      });
    const name = await attribute('name');
    const model = await attribute('model');
    await post('target', '/channels', { code: 'web', label: 'Web' });
    const type = await post('target', '/entity-types', {
      code: 'brand',
      label: 'Brand',
      base_group_ids: [group.id]
    });
    await send('PUT', `/workspaces/target/entity-types/${type.id}/hidden-attributes`, {
      hidden_attribute_ids: [name.id]
    });
    await send('PUT', `/workspaces/target/entity-types/${type.id}/requirements`, {
      requirements: [{ channel: 'web', attribute_id: model.id }]
    });
    const hiddenIn = async (workspace: string) =>
      (await exportOf(workspace)).entity_types!.find(({ code }) => code === 'brand')
        ?.hidden_attributes;
    const document = await exportOf('target');
    const brand = document.entity_types!.find(({ code }) => code === 'brand')!;
    expect(brand.hidden_attributes).toEqual(['name']);

    expect(await apply('default', document)).toMatchObject({ applied: true, problems: [] });
    expect(await hiddenIn('default')).toEqual(['name']);

    delete brand.hidden_attributes;
    expect((await preview('target', document)).changes).toEqual([]);

    brand.hidden_attributes = ['model'];
    expect((await preview('target', document)).problems).not.toEqual([]);
    brand.requirements = [{ channel: 'web', attribute: 'name' }];
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect(await hiddenIn('target')).toEqual(['model']);
  });

  it('carries hidden attributes of families, also when a requirement moves with them', async () => {
    const group = await post('target', '/attribute-groups', { code: 'basic', label: 'Basic' });
    const attribute = (code: string) =>
      post('target', '/attributes', {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      });
    const name = await attribute('name');
    const other = await attribute('model');
    await post('target', '/channels', { code: 'web', label: 'Web' });
    const type = await post('target', '/entity-types', {
      code: 'brand',
      label: 'Brand',
      base_group_ids: [group.id]
    });
    const family = await post('target', `/entity-types/${type.id}/families`, {
      code: 'small',
      label: 'Small'
    });
    await send('PUT', `/workspaces/target/families/${family.id}/hidden-attributes`, {
      hidden_attribute_ids: [name.id]
    });
    await send('PUT', `/workspaces/target/entity-types/${type.id}/requirements`, {
      requirements: [{ channel: 'web', attribute_id: other.id }]
    });
    const document = await exportOf('target');
    const small = document.families!.find(({ code }) => code === 'small')!;
    const brand = document.entity_types!.find(({ code }) => code === 'brand')!;
    const hiddenIn = async (workspace: string) =>
      (await exportOf(workspace)).families!.find(({ code }) => code === 'small')?.hidden_attributes;
    expect(small.hidden_attributes).toEqual(['name']);

    expect(await apply('default', document)).toMatchObject({ applied: true, problems: [] });
    expect(await hiddenIn('default')).toEqual(['name']);

    delete small.hidden_attributes;
    expect((await preview('target', document)).changes).toEqual([]);

    small.hidden_attributes = ['model'];
    expect((await preview('target', document)).problems).not.toEqual([]);
    brand.requirements = [{ channel: 'web', attribute: 'name' }];
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect(await hiddenIn('target')).toEqual(['model']);
  });

  it('carries required assets, and leaves them alone when older documents omit them', async () => {
    await post('target', '/channels', { code: 'web', label: 'Web' });
    const type = await post('target', '/entity-types', {
      code: 'brand',
      label: 'Brand',
      asset_roles: [{ role: 'gallery', kinds: null }]
    });
    const family = await post('target', `/entity-types/${type.id}/families`, {
      code: 'small',
      label: 'Small'
    });
    const gallery = {
      channel: 'web',
      role_code: 'gallery',
      kind: 'image',
      min_count: 1,
      blocking: false
    } as const;
    const tightened = { ...gallery, min_count: 3 };
    await send('PUT', `/workspaces/target/entity-types/${type.id}/asset-requirements`, {
      requirements: [gallery]
    });
    await send('PUT', `/workspaces/target/families/${family.id}/asset-requirements`, {
      requirements: [tightened]
    });
    const document = await exportOf('target');
    const requiredIn = async (workspace: string) => {
      const { entity_types, families } = await exportOf(workspace);
      return [
        entity_types!.find(({ code }) => code === 'brand')?.asset_requirements,
        families!.find(({ code }) => code === 'small')?.asset_requirements
      ];
    };
    expect(await requiredIn('target')).toEqual([[gallery], [tightened]]);

    expect(await apply('default', document)).toMatchObject({ applied: true, problems: [] });
    expect(await requiredIn('default')).toEqual([[gallery], [tightened]]);

    const brand = document.entity_types!.find(({ code }) => code === 'brand')!;
    const small = document.families!.find(({ code }) => code === 'small')!;
    delete brand.asset_requirements;
    delete small.asset_requirements;
    expect((await preview('target', document)).changes).toEqual([]);

    small.asset_requirements = [];
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect(await requiredIn('target')).toEqual([[gallery], []]);
  });

  it('carries translated names and the model language, which older documents leave alone', async () => {
    const setUp = async (workspace: string) => {
      await post(workspace, '/locales', { code: 'en', label: 'English' });
      await post(workspace, '/locales', { code: 'sv-SE', label: 'Swedish', fallback_code: 'en' });
    };
    const [source, target] = ['default', 'target'];
    await setUp(source);
    await setUp(target);
    const names = { label: 'Product', labels: { 'sv-SE': 'Produkt' } };
    const type = await post(source, '/entity-types', { code: 'product', ...names });
    await post(source, `/entity-types/${type.id}/families`, { code: 'shirt', ...names });
    const group = await post(source, '/attribute-groups', { code: 'basics', ...names });
    await post(source, '/attributes', { code: 'name', type: 'text', config: {}, ...names });

    await apply(target, await exportOf(source));
    const document = await exportOf(target);
    expect(document).toEqual(await exportOf(source));
    expect(document.attribute_groups?.[0]).toMatchObject(names);

    // Only a translation differs
    await send('PATCH', `/workspaces/${source}/attribute-groups/${group.id}`, {
      labels: { 'sv-SE': 'Grunder' }
    });
    const changed = await exportOf(source);
    expect((await preview(target, changed)).changes).toMatchObject([
      { section: 'attribute_groups', fields: ['labels'] }
    ]);
    await apply(target, changed);
    expect(await exportOf(target)).toEqual(changed);

    // Another model language takes the names along, and the old one can be switched off with it
    await send('PATCH', `/workspaces/${source}/locales/sv-SE`, {
      is_model_language: true,
      fallback_code: null
    });
    await send('PATCH', `/workspaces/${source}/locales/en`, { enabled: false });
    const swapped = await exportOf(source);
    expect(swapped.attribute_groups?.[0]).toMatchObject({
      label: 'Grunder',
      labels: { en: 'Product' }
    });
    await apply(target, swapped);
    expect(await exportOf(target)).toEqual(swapped);

    const older = {
      ...swapped,
      locales: swapped.locales!.map(({ is_model_language: _, ...locale }) => locale),
      attribute_groups: swapped.attribute_groups!.map(({ labels: _, ...item }) => item)
    };
    expect((await preview(target, older)).changes).toEqual([]);
  });

  it('updates whether translations need approval, and keeps it when older documents omit it', async () => {
    await post('target', '/locales', { code: 'sv-SE', label: 'Swedish' });
    const document = await exportOf('target');
    const locale = document.locales![0]!;

    for (const review_translations of [true, false]) {
      locale.review_translations = review_translations;
      const report = await apply('target', document);
      expect(report).toMatchObject({
        applied: true,
        changes: [{ key: 'sv-SE', action: 'change', fields: ['review_translations'] }]
      });
      expect((await exportOf('target')).locales).toMatchObject([{ review_translations }]);

      delete locale.review_translations;
      expect((await preview('target', document)).changes).toEqual([]);
      // Another change to the language leaves the setting as it is
      locale.label = `Swedish ${review_translations}`;
      expect((await apply('target', document)).applied).toBe(true);
      expect((await exportOf('target')).locales).toMatchObject([
        { label: locale.label, review_translations }
      ]);
    }
  });

  it('holds no records, members or secrets', async () => {
    const { type, family } = await buildModel('default');
    const record = await post('default', '/entities', {
      entity_type_id: type.id,
      family_id: family.id
    });
    const text = JSON.stringify(await exportOf('default'));
    expect(text).not.toContain(record.id);
    expect(text).not.toContain('admin');
    expect(text).not.toContain(type.id);
  });

  it('carries the market of a catalog and which channels follow it', async () => {
    await post('default', '/locales', { code: 'en', label: 'English' });
    await post('default', '/locales', { code: 'sv', label: 'Swedish' });
    const market = { country: 'SE', size_system: 'EU' };
    await post('default', '/catalogs', {
      code: 'sweden',
      label: 'Sweden',
      ...market,
      locale_codes: ['en', 'sv'],
      currency_codes: ['SEK']
    });
    await post('default', '/channels', { code: 'web', label: 'Web', catalog_code: 'sweden' });
    await post('default', '/channels', {
      code: 'print',
      label: 'Print',
      catalog_code: 'sweden',
      locale_codes: ['en'],
      currency_codes: []
    });
    const document = await exportOf('default');
    expect(document.catalogs).toMatchObject([
      { ...market, locales: ['en', 'sv'], currencies: ['SEK'] }
    ]);
    expect(document.channels).toMatchObject([
      { code: 'print', locales: ['en'], currencies: [] },
      { code: 'web', locales: null, currencies: null }
    ]);
    expect(await apply('target', document)).toMatchObject({ applied: true, problems: [] });
    expect(await exportOf('target')).toEqual(document);
    expect((await preview('target', document)).changes).toEqual([]);

    // Documents from before keep what is set
    const older: ModelDocument = {
      ...document,
      catalogs: [{ code: 'sweden', label: 'Sweden' }]
    };
    expect((await preview('target', older)).changes).toEqual([]);

    // A catalog goes before the locales it uses
    const rest: ModelDocument = {
      ...document,
      catalogs: [],
      channels: [],
      locales: document.locales!.filter(({ code }) => code !== 'sv')
    };
    expect(await apply('target', rest, { remove: true })).toMatchObject({
      applied: true,
      problems: []
    });
    expect(await exportOf('target')).toMatchObject({ catalogs: [], locales: [{ code: 'en' }] });
  });

  it('removes what only the target has only when asked to', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    await apply('target', document);
    await post('target', '/locales', { code: 'de', label: 'German' });
    const extra = await post('target', '/attributes', {
      code: 'legacy',
      label: 'Legacy',
      type: 'text',
      config: {}
    });

    const planned = await preview('target', document);
    expect(planned.changes.map(c => [c.section, c.key, c.action])).toEqual([
      ['locales', 'de', 'remove'],
      ['attributes', 'legacy', 'remove']
    ]);
    await apply('target', document);
    expect((await exportOf('target')).locales?.map(l => l.code)).toContain('de');

    expect(await apply('target', document, { remove: true })).toMatchObject({ applied: true });
    const after = await exportOf('target');
    expect(after.locales?.map(l => l.code)).not.toContain('de');
    expect(after.attributes?.find(a => a.code === 'legacy')?.archived).toBe(true);
    expect(extra.id).toBeDefined();
  });

  it('changes what differs and keeps options only the target has', async () => {
    await buildModel('default');
    await apply('target', await exportOf('default'));
    const document = await exportOf('default');
    const colour = document.attributes!.find(a => a.code === 'colour')!;
    colour.label = 'Color';
    colour.config = { options: [{ code: 'red', label: 'Röd', retired: false }] };

    const report = await apply('target', document);
    expect(report.applied).toBe(true);
    expect(report.changes).toMatchObject([
      { section: 'attributes', key: 'colour', action: 'change', fields: ['config', 'label'] }
    ]);
    const after = (await exportOf('target')).attributes!.find(a => a.code === 'colour')!;
    expect(after.label).toBe('Color');
    expect(after.config).toEqual({
      options: [
        { code: 'red', label: 'Röd', retired: false },
        { code: 'blue', label: 'Blue', retired: false }
      ]
    });
  });

  it('holds changes that lose stored values until they are confirmed', async () => {
    const { type, family, name } = await buildModel('default');
    const record = await post('default', '/entities', {
      entity_type_id: type.id,
      family_id: family.id
    });
    await send('PUT', `/workspaces/default/entities/${record.id}/values/${name.id}/sv-SE/*/*`, {
      value: 'Tröja'
    });
    const document = await exportOf('default');
    document.attributes!.find(a => a.code === 'name')!.localizable = false;

    const planned = await preview('default', document);
    expect(planned.value_losses).toMatchObject([{ section: 'attributes', key: 'name', count: 1 }]);

    const refused = await apply('default', document);
    expect(refused.applied).toBe(false);
    expect((await exportOf('default')).attributes!.find(a => a.code === 'name')!.localizable).toBe(
      true
    );

    const applied = await apply('default', document, { discard_values: true });
    expect(applied.applied).toBe(true);
    expect((await exportOf('default')).attributes!.find(a => a.code === 'name')!.localizable).toBe(
      false
    );
  });

  it('applies nothing when a removal is refused', async () => {
    const { type, family, name } = await buildModel('default');
    const document = await exportOf('default');
    const record = await post('default', '/entities', {
      entity_type_id: type.id,
      family_id: family.id
    });
    await send('PUT', `/workspaces/default/entities/${record.id}/values/${name.id}/sv-SE/*/*`, {
      value: 'Tröja'
    });
    document.locales = document.locales!.filter(locale => locale.code !== 'sv-SE');
    document.channels![0]!.locales = ['en'];
    document.catalogs![0]!.label = 'Renamed';

    const report = await apply('default', document, { remove: true });
    expect(report.applied).toBe(false);
    expect(report.problems).toMatchObject([{ section: 'locales', key: 'sv-SE' }]);
    expect((await exportOf('default')).catalogs![0]!.label).toBe('Retail');
  });

  it('removes something of every kind that only the target has', async () => {
    await buildModel('default');
    const model = await exportOf('default');
    await apply('target', model);

    // The same model again with more of everything, imported over with the original
    await post('target', '/catalogs', { code: 'outlet', label: 'Outlet' });
    await post('target', '/locales', { code: 'de', label: 'German' });
    await post('target', '/locales', { code: 'de-AT', label: 'Austrian', fallback_code: 'de' });
    const type = (
      await send<{ id: string; code: string }[]>('GET', '/workspaces/target/entity-types')
    )[0]!;
    const group = await post('target', '/attribute-groups', { code: 'extras', label: 'Extras' });
    const extra = await post('target', '/attributes', {
      code: 'legacy',
      label: 'Legacy',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    const family = await post('target', `/entity-types/${type.id}/families`, {
      code: 'sock',
      label: 'Sock',
      group_ids: [group.id]
    });
    await post('target', '/category-trees', { code: 'b2b', label: 'B2B' });
    const top = await post('target', '/category-trees/b2b/categories', { code: 'a', label: 'A' });
    await post('target', '/category-trees/b2b/categories', {
      code: 'b',
      label: 'B',
      parent_id: top.id
    });
    await post('target', '/asset-roles', { code: 'extra_two', label: 'Two', kinds: ['image'] });
    await post('target', '/channels', {
      code: 'b2b',
      label: 'B2B',
      catalog_code: 'outlet',
      locale_codes: ['de-AT'],
      category_trees: [{ tree_code: 'b2b', role: 'navigation' }]
    });
    await send('PUT', `/workspaces/target/families/${family.id}/requirements`, {
      requirements: [{ channel: 'b2b', attribute_id: extra.id }]
    });
    await post('target', '/relation-types', { code: 'spare', label: 'Spare' });
    await post('target', `/entity-types/${type.id}/quality-criteria`, {
      criterion: { kind: 'completeness', channel: 'b2b', weight: 1, config: {} }
    });
    await post('target', '/quality/ignored-words', { locale: 'de', word: 'regal' });
    await post('target', '/rules', {
      code: 'legacy_default',
      entity_type_id: type.id,
      rule: {
        name: 'Legacy',
        enabled: true,
        family_ids: [],
        target: { attribute_id: extra.id, locales: ['*'], channels: ['*'] },
        action: { kind: 'default', value: 'x' }
      }
    });
    await post('target', '/import-sources', {
      code: 'pim',
      name: 'PIM',
      match: { column: 'sku', system: 'pim' },
      columns: [{ column: 'x', attribute_id: extra.id }]
    });
    await post('target', '/roles', { label: 'Spare', capabilities: ['workspace.view'] });

    await post('target', `/entity-types/${type.id}/identifier-types`, {
      code: 'pim',
      label: 'PIM',
      format: 'digits'
    });

    const report = await apply('target', model, { remove: true });
    expect(report).toMatchObject({ applied: true, problems: [] });
    const after = await exportOf('target');
    expect({ ...after, attributes: after.attributes!.filter(a => !a.archived) }).toEqual(model);
  });

  it('carries a changed structure of a relation type', async () => {
    await post('default', '/relation-types', { code: 'kit', label: 'Kit' });
    expect((await apply('target', await exportOf('default'))).applied).toBe(true);
    const structure = {
      fields: [{ key: 'quantity', label: 'Quantity', kind: 'integer', required: true, min: 1 }],
      unique_endpoint_pair: true,
      acyclic: true
    };
    await send('PATCH', '/workspaces/default/relation-types/kit', structure);
    expect(await apply('target', await exportOf('default'))).toMatchObject({
      applied: true,
      problems: []
    });
    const { relation_types } = await exportOf('target');
    expect(relation_types!.find(type => type.code === 'kit')).toMatchObject(structure);
  });

  it('takes over another order of the groups of a type', async () => {
    const groups = [
      await post('default', '/attribute-groups', { code: 'first', label: 'First' }),
      await post('default', '/attribute-groups', { code: 'second', label: 'Second' })
    ];
    const type = await post('default', '/entity-types', {
      code: 'item',
      label: 'Item',
      base_group_ids: groups.map(({ id }) => id)
    });
    await apply('target', await exportOf('default'));

    await send('PATCH', `/workspaces/default/entity-types/${type.id}`, {
      base_group_ids: groups.map(({ id }) => id).reverse()
    });
    const model = await exportOf('default');
    expect((await preview('target', model)).changes).toMatchObject([
      { section: 'entity_types', key: 'item', action: 'change' }
    ]);
    await apply('target', model);
    const after = await exportOf('target');
    expect(after.entity_types?.find(({ code }) => code === 'item')?.base_groups).toEqual([
      'second',
      'first'
    ]);
  });

  it('migrates variant levels that records use', async () => {
    const { type, family, colour, group } = await buildModel('default');
    const size = await post('default', '/attributes', {
      code: 'size',
      label: 'Size',
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
    const [definition] = await send<{ id: string }[]>(
      'GET',
      `/workspaces/default/families/${family.id}/variant-definitions`
    );
    const root = await post('default', '/entities', {
      entity_type_id: type.id,
      family_id: family.id,
      variant_definition_id: definition!.id
    });
    await post('default', '/entities', {
      entity_type_id: type.id,
      parent_id: root.id,
      axis_values: { [colour.id]: 'red' }
    });
    const document = await exportOf('default');
    document.variant_definitions![0]!.levels = [{ axes: ['colour'], attributes: ['size'] }];

    const report = await apply('default', document);
    expect(report).toMatchObject({ applied: true, problems: [], value_losses: [] });
    expect((await exportOf('default')).variant_definitions![0]!.levels[0]!.attributes).toEqual([
      'size'
    ]);
    expect(size.id).toBeDefined();

    // Levels that the records do not fit are refused
    document.variant_definitions![0]!.levels = [{ axes: ['size'], attributes: [] }];
    expect((await preview('default', document)).problems).toMatchObject([
      { section: 'variant_definitions' }
    ]);
  });

  it('refuses a workspace that changed since the preview', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const { plan_hash } = await preview('target', document);
    await post('target', '/locales', { code: 'en', label: 'English' });

    const report = await send<Report>('POST', '/workspaces/target/model/apply', {
      document,
      plan_hash
    });
    expect(report.applied).toBe(false);
    expect((await exportOf('target')).attributes).toEqual([]);
  });

  it('refuses a changed definition even when the change summary is the same', async () => {
    await post('default', '/attributes', {
      code: 'stock',
      label: 'Stock',
      type: 'number',
      config: { decimals: 2 }
    });
    const document = await exportOf('default');
    const planned = await preview('target', document);
    document.attributes!.find(a => a.code === 'stock')!.config = { decimals: 1 };

    const refused = await send<Report>('POST', '/workspaces/target/model/apply', {
      document,
      plan_hash: planned.plan_hash
    });
    expect(refused.applied).toBe(false);
    expect(refused.changes).toEqual(planned.changes);
    expect(refused.plan_hash).not.toBe(planned.plan_hash);
    expect((await exportOf('target')).attributes).toEqual([]);
  });

  it('refuses a changed existing definition even when the same fields would change', async () => {
    const stock = await post('target', '/attributes', {
      code: 'stock',
      label: 'Stock',
      type: 'number',
      config: { decimals: 1 }
    });
    const document = await exportOf('target');
    document.attributes!.find(a => a.code === 'stock')!.config = { decimals: 2 };
    const planned = await preview('target', document);
    await send('PATCH', `/workspaces/target/attributes/${stock.id}`, { config: { decimals: 0 } });
    const before = await exportOf('target');

    const refused = await send<Report>('POST', '/workspaces/target/model/apply', {
      document,
      plan_hash: planned.plan_hash
    });
    expect(refused.applied).toBe(false);
    expect(refused.changes).toEqual(planned.changes);
    expect(refused.plan_hash).not.toBe(planned.plan_hash);
    expect(await exportOf('target')).toEqual(before);
  });

  it('accepts equivalent import-source value maps regardless of object key order', async () => {
    await buildModel('default');
    const document = await exportOf('default');
    const source = document.import_sources![0]!;
    const column = {
      column: 'Colour',
      attribute: 'colour',
      locale: '*',
      catalog: '*',
      channel: '*'
    };
    source.columns = [{ ...column, value_map: { Red: 'red', Blue: 'blue' } }];
    const planned = await preview('target', document);
    expect(planned.problems).toEqual([]);
    source.columns = [{ ...column, value_map: { Blue: 'blue', Red: 'red' } }];
    const result = await send<Report>('POST', '/workspaces/target/model/apply', {
      document,
      plan_hash: planned.plan_hash
    });
    expect(result.applied).toBe(true);
    expect(result.plan_hash).toBe(planned.plan_hash);
  });

  it('requires a new preview when removal mode changes', async () => {
    await post('target', '/attributes', {
      code: 'stock',
      label: 'Stock',
      type: 'number',
      config: {}
    });
    const before = await exportOf('target');
    const document = { ...before, attributes: [] };
    const planned = await preview('target', document);
    const refused = await send<Report>('POST', '/workspaces/target/model/apply', {
      document,
      plan_hash: planned.plan_hash,
      remove: true
    });
    expect(refused.applied).toBe(false);
    expect(refused.changes).toEqual(planned.changes);
    expect(refused.plan_hash).not.toBe(planned.plan_hash);
    expect(await exportOf('target')).toEqual(before);
  });

  describe('smart categories', () => {
    type Category = NonNullable<ModelDocument['categories']>[number];

    /** The same model in both workspaces, and what the tests need of the target. */
    const setup = async () => {
      await buildModel('default');
      const document = await exportOf('default');
      expect((await apply('target', document)).applied).toBe(true);
      const list = <T = { id: string; code: string }>(path: string) =>
        send<T[]>('GET', `/workspaces/target${path}`);
      const type = (await list('/entity-types')).find(one => one.code === 'product')!;
      const family = (await list(`/entity-types/${type.id}/families`)).find(
        one => one.code === 'shirt'
      )!;
      const colour = (await list('/attributes')).find(one => one.code === 'colour')!;
      const category = async (code = 'red') =>
        (await db.categories.listCategories('target', 'web')).find(one => one.code === code)!;
      const members = async (code = 'red') =>
        (await db.categories.listEntityIds('target', (await category(code)).id)).toSorted();
      const shirt = async (value?: string) => {
        const { id } = await post('target', '/entities', {
          entity_type_id: type.id,
          family_id: family.id
        });
        if (value !== undefined) {
          await send('PUT', `/workspaces/target/entities/${id}/values/${colour.id}/*/*/*`, {
            value
          });
        }
        return id;
      };
      const red = document.categories!.find(one => one.code === 'red')!;
      return { document, red, type, family, category, members, shirt };
    };

    /** Changes the conditions of a category in a document. */
    const ask = (
      category: Category,
      conditions: NonNullable<Category['criteria']>['record_filter']['conditions']
    ) => {
      category.criteria = {
        entity_type: 'product',
        record_filter: { match: 'all', conditions }
      };
    };

    it('names what the criteria refer to by code, and moves the records with them', async () => {
      const { document, red, members, shirt } = await setup();
      expect(red.criteria).toEqual({
        entity_type: 'product',
        applies_to: 'records',
        record_filter: {
          match: 'all',
          conditions: [
            { field: 'family', op: 'any_of', values: ['shirt'] },
            { field: 'attribute', attribute: 'colour', op: 'any_of', values: ['red'] }
          ]
        }
      });
      expect(document.categories!.find(one => one.code === 'tops')!.criteria).toBeNull();

      const [, blue] = [await shirt('red'), await shirt('blue')];
      const before = red.criteria;
      ask(red, [{ field: 'attribute', attribute: 'colour', op: 'any_of', values: ['blue'] }]);
      const planned = await preview('target', document);
      expect(planned.changes).toMatchObject([
        { key: 'web/red', fields: ['criteria'], criteria: { before, after: red.criteria } }
      ]);
      expect(await members()).not.toContain(blue);
      expect((await apply('target', document)).applied).toBe(true);
      expect(await members()).toEqual([blue]);
      expect((await preview('target', document)).changes).toEqual([]);
    });

    it('matches records by what they are after the import', async () => {
      const { document, red, members, shirt } = await setup();
      const id = await shirt('red');
      // It has one of the three things required, until this import stops requiring a name
      for (const type of document.entity_types!) type.requirements = [];
      ask(red, [{ field: 'completeness', channel: 'shop', locale: 'en', min: 50 }]);
      expect((await apply('target', document)).applied).toBe(true);
      expect(await members()).toEqual([id]);
    });

    it('reports what the workspace does not have, and then applies nothing', async () => {
      const { document, red, category } = await setup();
      const before = await category();
      ask(red, [
        { field: 'attribute', attribute: 'gone', op: 'is_empty' },
        { field: 'family', op: 'none_of', values: ['no_family'] },
        { field: 'catalog', op: 'none_of', values: ['no_catalog'] },
        { field: 'channel', channel: 'no_channel' },
        { field: 'outdated', locale: 'xx' },
        { field: 'identifier', op: 'is_empty', system: 'no_system' }
      ]);
      const report = await apply('target', document);
      expect(report.applied).toBe(false);
      expect(report.problems).toMatchObject([{ section: 'categories', key: 'web/red' }]);
      const { message } = report.problems[0]!;
      for (const code of ['gone', 'no_family', 'no_catalog', 'no_channel', 'xx', 'no_system']) {
        expect(message).toContain(`'${code}' was not found`);
      }

      ask(red, [{ field: 'attribute', attribute: 'colour', op: 'none_of', values: ['pink'] }]);
      expect((await preview('target', document)).problems).toMatchObject([{ key: 'web/red' }]);
      expect(await category()).toEqual(before);
    });

    it('reports criteria about something that the same import removes', async () => {
      const { document, red, type } = await setup();
      await post('target', `/entity-types/${type.id}/families`, { code: 'sock', label: 'Sock' });
      ask(red, [{ field: 'family', op: 'none_of', values: ['sock'] }]);
      expect((await preview('target', document)).problems).toEqual([]);
      expect((await preview('target', document, true)).problems).toMatchObject([
        { key: 'web/red', message: expect.stringContaining("Family 'sock'") }
      ]);
    });

    it('leaves out criteria about records, which are not in a model, and imports the rest', async () => {
      const { document, red, category, shirt } = await setup();
      const before = await category();
      ask(red, [{ field: 'attribute', attribute: 'brand', op: 'any_of', values: ['elsewhere'] }]);
      document.categories!.push({ ...red, code: 'nike', label: 'Nike' });
      document.catalogs![0]!.label = 'Renamed';
      const report = await apply('target', document);
      expect(report).toMatchObject({ applied: true, problems: [] });
      expect(report.notes).toHaveLength(2);
      expect(report.notes.join()).toContain('web/nike');
      expect(report.changes.some(change => change.criteria)).toBe(false);
      expect((await exportOf('target')).catalogs![0]!.label).toBe('Renamed');
      expect((await category()).rule).toEqual(before.rule);
      expect((await category('nike')).rule).toBeNull();

      // One that is here can be asked for
      ask(red, [
        { field: 'attribute', attribute: 'brand', op: 'any_of', values: [await shirt('red')] }
      ]);
      document.categories!.pop();
      const known = await apply('target', document);
      expect(known).toMatchObject({ applied: true, notes: [] });
      expect((await category()).rule).not.toEqual(before.rule);
    });

    it('leaves criteria alone when older documents omit them, and takes them away on null', async () => {
      const { document, red, category, members, shirt } = await setup();
      const id = await shirt('red');
      const { rule } = await category();
      await reconcileWorkspace(db, 'target');
      expect(await members()).toEqual([id]);

      delete red.criteria;
      red.label = 'Reds';
      expect((await preview('target', document)).changes).toMatchObject([{ fields: ['label'] }]);
      expect((await apply('target', document)).applied).toBe(true);
      expect(await category()).toMatchObject({ label: 'Reds', rule });

      red.criteria = null;
      expect((await preview('target', document)).changes).toMatchObject([
        { fields: ['criteria'], note: expect.stringContaining('manual') }
      ]);
      expect((await apply('target', document)).applied).toBe(true);
      expect((await category()).rule).toBeNull();
      expect(await members()).toEqual([id]);
    });

    it('copies the conditions of a catalog, naming categories by code', async () => {
      const { document, type, shirt } = await setup();
      const [catalog] = document.catalogs!;
      expect(catalog!.criteria).toBeNull();
      const [red, blue] = [await shirt('red'), await shirt('blue')];
      const categoryOf = (code: string) => [
        {
          entity_type: 'product',
          record_filter: {
            match: 'all' as const,
            conditions: [
              { field: 'category' as const, op: 'any_of' as const, values: [{ tree: 'web', code }] }
            ]
          }
        }
      ];
      catalog!.criteria = categoryOf('red');
      expect((await preview('target', document)).changes).toMatchObject([
        { section: 'catalogs', fields: ['criteria'], note: expect.stringContaining('conditions') }
      ]);
      expect((await apply('target', document)).applied).toBe(true);
      // The smart category is settled first, and the catalog by what it then holds
      const members = await db.catalogs.listEntityIds('target', catalog!.code);
      expect(members).toContain(red);
      expect(members).not.toContain(blue);
      const stored = (await db.catalogs.getCatalog('target', catalog!.code))!;
      expect(stored.criteria![0]!.entity_type_id).toBe(type.id);
      expect((await exportOf('target')).catalogs![0]!.criteria).toEqual(catalog!.criteria);

      catalog!.criteria = categoryOf('gone');
      expect((await preview('target', document)).problems).toMatchObject([
        { section: 'catalogs', message: expect.stringContaining("Category 'web/gone'") }
      ]);
      // An older document says nothing of conditions
      delete catalog!.criteria;
      expect((await preview('target', document)).changes).toEqual([]);
    });

    it('copies the conditions of a channel after what they ask for, and leaves them out alone', async () => {
      const { document, type, shirt } = await setup();
      const channel = document.channels![0]!;
      expect(channel.criteria).toBeNull();
      const [red, blue] = [await shirt('red'), await shirt('blue')];
      const inCategory = (code: string) => [
        {
          entity_type: 'product',
          record_filter: {
            match: 'all' as const,
            conditions: [
              { field: 'category' as const, op: 'any_of' as const, values: [{ tree: 'web', code }] }
            ]
          }
        }
      ];
      channel.criteria = inCategory('red');
      expect((await preview('target', document)).changes).toMatchObject([
        { section: 'channels', fields: ['criteria'], note: expect.stringContaining('conditions') }
      ]);
      expect((await apply('target', document)).applied).toBe(true);
      const products = await db.channels.listProducts('target', channel.code);
      expect(products).toContain(red);
      expect(products).not.toContain(blue);
      const stored = (await db.locales.getChannel('target', channel.code))!;
      expect(stored.criteria![0]!.entity_type_id).toBe(type.id);
      const copied = (await exportOf('target')).channels!.find(one => one.code === channel.code);
      expect(copied!.criteria).toEqual(channel.criteria);

      channel.criteria = inCategory('gone');
      expect((await preview('target', document)).problems).toMatchObject([
        { section: 'channels', message: expect.stringContaining("Category 'web/gone'") }
      ]);
      // An older document says nothing of conditions
      delete channel.criteria;
      expect((await preview('target', document)).changes).toEqual([]);
      channel.criteria = null;
      expect((await apply('target', document)).applied).toBe(true);
      expect((await db.locales.getChannel('target', channel.code))!.criteria).toBeNull();
      expect(await db.channels.listProducts('target', channel.code)).toEqual([]);
    });

    it('keeps the pins and exclusions of the target, and copies none', async () => {
      const { document, red, category, members, shirt } = await setup();
      const [matching, pinned, excluded] = [
        await shirt('blue'),
        await shirt('red'),
        await shirt('blue')
      ];
      const { id: category_id } = await category();
      for (const [entity_id, kind] of [
        [pinned, 'pin'],
        [excluded, 'exclude']
      ] as const) {
        await db.categories.setOverride({
          workspace_id: 'target',
          category_id,
          entity_id,
          kind,
          created_at: new Date(),
          created_by: null
        });
      }
      const exported = JSON.stringify(await exportOf('target'));
      expect(exported).not.toContain(pinned);
      expect(exported).not.toContain(excluded);

      ask(red, [{ field: 'attribute', attribute: 'colour', op: 'any_of', values: ['blue'] }]);
      expect((await apply('target', document)).applied).toBe(true);
      expect(await members()).toEqual([matching, pinned].toSorted());
      expect(await db.categories.listOverrides('target', category_id)).toHaveLength(2);
    });
  });

  it('needs the right to edit the schema', async () => {
    const now = new Date();
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'jane',
      email: null,
      display_name: 'Jane',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    await db.workspaces.setMemberRoles('default', user.id, ['editor'], now);
    const jane = await login('jane');
    expect((await call('GET', '/workspaces/default/model', undefined, jane)).status).toBe(403);
  });
});

const exportOfEmpty = async () => {
  await send('POST', '/workspaces', { id: `empty-${randomUUID().slice(0, 8)}`, name: 'Empty' });
  const workspaces = await send<{ id: string }[]>('GET', '/workspaces');
  return exportOf(workspaces.find(w => w.id.startsWith('empty-'))!.id);
};

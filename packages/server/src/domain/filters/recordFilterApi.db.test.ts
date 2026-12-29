import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createSqliteDatabase, migratedSqliteImage } from '../../db/sqliteDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { reconcileWorkspace } from '../categories/smartCategories';
import { backfillRichTextSearch } from '../values/valueService';
import { convertStoredFilters } from './storedFilters';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let name: string;
let price: string;
let story: string;
/** Active, named Oak and in the shop. */
let oak: string;
/** A draft without a name, in no catalog. */
let bare: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  const text = await response.text();
  expect([200, 201, 202, 204], `${method} ${path} ${text}`).toContain(response.status);
  return (text === '' ? undefined : JSON.parse(text)) as T;
};

const statusOf = async (method: string, path: string, body?: unknown) =>
  (await call(method, path, body)).status;

const all = (...conditions: Condition[]): RecordFilter => ({ match: 'all', conditions });
const drafts: Condition = { field: 'status', op: 'any_of', values: ['draft'] };
const notDraft: Condition = { field: 'status', op: 'none_of', values: ['draft'] };

const queryOf = (record_filter: RecordFilter, more: Record<string, string> = {}) =>
  new URLSearchParams({
    entity_type_id: typeId,
    record_filter: JSON.stringify(record_filter),
    ...more
  }).toString();

const search = async (...conditions: Condition[]) =>
  (
    await send<{ items: { entity: { id: string } }[] }>(
      'GET',
      `${base}/entities/search?${queryOf(all(...conditions))}`
    )
  ).items.map(item => item.entity.id);

const start = async (database: DatabaseAdapter) => {
  db = database;
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const session = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = session.headers
    .getSetCookie()
    .map(one => one.split(';')[0])
    .join('; ');
};

const seed = async (database: DatabaseAdapter) => {
  await createAdminUser(database, argon2PasswordHasher, { username: 'admin', password });
  await start(database);
  await send('POST', `${base}/locales`, { code: 'en', label: 'English' });
  await send('POST', `${base}/catalogs`, { code: 'shop', label: 'Shop' });
  await send('POST', `${base}/channels`, { code: 'web', label: 'Web', locale_codes: ['en'] });
  const group = await send('POST', `${base}/attribute-groups`, { code: 'all', label: 'All' });
  typeId = (
    await send('POST', `${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      can_be_categorized: true,
      base_group_ids: [group.id]
    })
  ).id;
  const attribute = async (code: string, type: string) =>
    (
      await send('POST', `${base}/attributes`, {
        code,
        label: code,
        type,
        group_ids: [group.id],
        config: {}
      })
    ).id;
  name = await attribute('name', 'text');
  price = await attribute('price', 'price');
  story = await attribute('story', 'rich_text');
  const record = async (body: object) =>
    (await send('POST', `${base}/entities`, { entity_type_id: typeId, ...body })).id;
  oak = await record({ status: 'active', catalog_codes: ['shop'] });
  bare = await record({});
  await send('PUT', `${base}/entities/${oak}/values/${name}/*/*/*`, { value: 'Oak' });
  await send('POST', `${base}/category-trees`, { code: 'main', label: 'Main', kind: 'master' });
};

type Category = {
  id: string;
  criteria: SmartCriteria | null;
  problems?: { condition: number; kind: string }[];
};

const createCategory = (body: object) =>
  send<Category>('POST', `${base}/category-trees/main/categories`, {
    code: 'smart',
    label: 'Smart',
    ...body
  });

const smart = (...conditions: Condition[]) => ({
  criteria: { entity_type_id: typeId, record_filter: all(...conditions) }
});

const membersOf = async (id: string) => {
  const { items } = await send<{ items: { entity: { id: string } }[] }>(
    'GET',
    `${base}/categories/${id}/entities`
  );
  return items.map(item => item.entity.id);
};

afterEach(() => db.core.close());

describe('record filters in the API', () => {
  beforeEach(async () => seed(await createTestDatabase()));

  it('find what has no value, does not equal or is none of', async () => {
    const about = { field: 'attribute', attribute_id: name } as const;
    expect(await search({ ...about, op: 'is_empty' })).toEqual([bare]);
    expect(await search({ ...about, op: 'not_equals', value: 'Oak' })).toEqual([bare]);
    expect(await search({ ...about, op: 'equals', value: 'Oak' })).toEqual([oak]);
    expect(await search(notDraft)).toEqual([oak]);
    expect(await search({ field: 'attribute', attribute_id: price, op: 'is_empty' })).toHaveLength(
      2
    );
    const facets = await send<{ facets: Record<string, unknown> }>(
      'GET',
      `${base}/entities/facets?${queryOf(all({ ...about, op: 'is_empty' }), { facet_ids: 'status' })}`
    );
    expect(facets.facets['status']).toEqual([{ value: 'draft', count: 1 }]);
    const records = await send<{ items: { id: string }[] }>(
      'GET',
      `${base}/records?${queryOf(all(notDraft), { root_matches: 'true' })}`
    );
    expect(records.items.map(item => item.id)).toEqual([oak]);
  });

  it('refuse what makes no sense', async () => {
    const searching = (query: string) => statusOf('GET', `${base}/entities/search?${query}`);
    expect(await searching(queryOf(all(drafts), { status: 'draft' }))).toBe(400);
    // What a list shows can be sent along
    expect(await searching(queryOf(all(drafts), { locale: 'en' }))).toBe(200);
    expect(await searching(`entity_type_id=${typeId}&record_filter=nonsense`)).toBe(400);
    const unsupported: Condition = {
      field: 'attribute',
      attribute_id: price,
      op: 'equals',
      value: 1
    };
    expect(await searching(queryOf(all(unsupported)))).toBe(400);
    expect(await searching(queryOf(all({ field: 'text', text: 'a' })))).toBe(400);
    expect(await statusOf('GET', `${base}/records?${queryOf(all(drafts))}`)).toBe(400);
  });

  it('come back in both forms, and only where the old one can say the same', async () => {
    const view = (body: object) =>
      send<{ id: string; query?: unknown; record_filter: unknown; list_options: unknown }>(
        'POST',
        `${base}/saved-views`,
        { name: 'View', entity_type_id: typeId, ...body }
      );
    const old = await view({ query: { status: 'draft', locale: 'en' } });
    expect(old).toMatchObject({
      record_filter: all(drafts),
      list_options: { locale: 'en' },
      query: { status: 'draft', locale: 'en' }
    });
    const later = await view({ record_filter: all(notDraft) });
    expect(later.record_filter).toEqual(all(notDraft));
    expect(later).not.toHaveProperty('query');
    // What was returned can be sent back, but not a contradiction
    const path = `${base}/saved-views/${old.id}`;
    const { query, record_filter, list_options } = old;
    expect(await statusOf('PATCH', path, { query, record_filter, list_options })).toBe(200);
    expect(await statusOf('PATCH', path, { query, record_filter: all(notDraft) })).toBe(400);
  });

  it('find part of a text, in rich text by what is read', async () => {
    const about = { field: 'attribute', attribute_id: story } as const;
    const value = '<p class="lead">Soft T<b>B</b>D</p>';
    await send('PUT', `${base}/entities/${oak}/values/${story}/*/*/*`, { value });
    expect(await search({ ...about, op: 'contains', text: 'soft tbd' })).toEqual([oak]);
    expect(await search({ ...about, op: 'not_contains', text: 'tbd' })).toEqual([bare]);
    expect(await search({ ...about, op: 'contains', text: 'lead' })).toEqual([]);
    expect(await search({ field: 'text', text: 'lead' })).toEqual([]);
    const statusFor = (condition: Condition) =>
      statusOf('GET', `${base}/entities/search?${queryOf(all(condition))}`);
    expect(await statusFor({ ...about, op: 'contains', text: 'TB' })).toBe(400);
    expect(await statusFor({ ...about, op: 'at_least', count: 1 })).toBe(400);
  });

  it('select the records of a bulk action', async () => {
    const preview = (selection: object) =>
      call('POST', `${base}/bulk-actions/preview`, {
        selection: { entity_type_id: typeId, ...selection },
        action: { type: 'set', attribute_id: name, value: 'Elm' }
      });
    const response = await preview({ record_filter: all(notDraft) });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ selected: 1 });
    expect(
      (await preview({ filter: { status: 'draft' }, record_filter: all(notDraft) })).status
    ).toBe(400);
  });

  it('leave a smart category alone while a condition is broken, and say which', async () => {
    await send('POST', `${base}/catalogs`, { code: 'season', label: 'Season' });
    const season: Condition = { field: 'catalog', op: 'none_of', values: ['season'] };
    const category = await createCategory(smart(drafts, season));
    expect(category).not.toHaveProperty('rule');
    expect(await membersOf(category.id)).toEqual([bare]);
    expect(await send('GET', `${base}/categories/${category.id}`)).not.toHaveProperty('problems');

    await send('DELETE', `${base}/catalogs/season`);
    await reconcileWorkspace(db, 'default');
    expect(await membersOf(category.id)).toEqual([bare]);
    // Also of a record that would no longer match, and one that newly does
    await send('PATCH', `${base}/entities/${bare}`, { status: 'active' });
    await send('PATCH', `${base}/entities/${oak}`, { status: 'draft' });
    expect(await membersOf(category.id)).toEqual([bare]);
    expect(await send('GET', `${base}/categories/${category.id}`)).toMatchObject({
      problems: [{ condition: 1, kind: 'missing' }]
    });

    const path = `${base}/categories/${category.id}`;
    expect(await statusOf('PATCH', path, smart(drafts, season))).toBe(400);
    await send('PATCH', path, smart(drafts));
    expect(await membersOf(category.id)).toEqual([oak]);
  });
});

describe('filters stored before there were conditions', () => {
  it('hold the same records once rewritten, which happens once', async () => {
    await seed(createSqliteDatabase(':memory:', migratedSqliteImage()));
    const view = await send('POST', `${base}/saved-views`, {
      name: 'View',
      entity_type_id: typeId,
      query: {}
    });
    const category = await createCategory(smart());
    const release = await send<{ id: string; release: { id: string } }>(
      'POST',
      `${base}/channels/web/releases`,
      {
        name: 'Release',
        locale: 'en',
        selection: { entity_type_id: typeId, filter: {} }
      }
    );
    const writes = { attribute_id: name, locales: ['*'], channels: ['*'] };
    const action = { kind: 'default', value: 'x' };
    const derived = await send('POST', `${base}/rules`, {
      code: 'derived',
      entity_type_id: typeId,
      rule: { name: 'Rule', enabled: false, family_ids: [], target: writes, action }
    });
    const raw = new Database((db as DatabaseAdapter & { serialize: () => Buffer }).serialize());
    await db.core.close();

    // As the server before conditions wrote them
    const status = { status: 'draft' };
    const query = { ...status, locale: 'en', completeness_channel: 'web' };
    const rule = { entity_type_id: typeId, any_of: [status, { q: 'Oak' }] };
    const limited = { ...status, completeness_min: 0 };
    const selection = { entity_type_id: typeId, filter: limited };
    const counts = { matched: 1, ineligible: 0, not_ready: 0 };
    const byIds = { entity_type_id: typeId, ids: [oak] };
    const set = (table: string, column: string, value: unknown, id: string) =>
      raw.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(JSON.stringify(value), id);
    set('saved_view', 'query', query, view.id);
    set('category', 'rule', rule, category.id);
    set('workspace_release', 'selection', selection, release.release.id);
    set(
      'channel_release',
      'resolved_criteria',
      { filter: limited, view_name: null, ...counts },
      release.id
    );
    const family_ids = ['family'];
    const conditions = [{ operator: 'is_empty', attribute_id: name }];
    set(
      'derivation_rule',
      'definition',
      { family_ids, conditions, target: writes, action },
      derived.id
    );
    const user = (raw.prepare('SELECT id FROM app_user').get() as { id: string }).id;
    const at = '2026-01-01T00:00:00.000Z';
    raw
      .prepare(`INSERT INTO workspace_publication (id, workspace_id, target_workspace_id, name,
      selections, excluded_ids, status, auto_apply, created_by, created_at, updated_at)
      VALUES ('publication', 'default', 'other', 'P', ?, '[]', 'active', 0, ?, ?, ?)`)
      .run(JSON.stringify([byIds, { entity_type_id: typeId, filter: status }]), user, at, at);
    const stamps = () =>
      ['saved_view', 'workspace_publication'].map(table =>
        raw.prepare(`SELECT updated_at FROM ${table}`).all()
      );
    const before = stamps();
    const image = raw.serialize();
    raw.close();

    await start(createSqliteDatabase(':memory:', image));
    const read = async () => ({
      view: await db.savedViews.getView('default', view.id),
      category: await db.categories.getCategory('default', category.id),
      release: await send('GET', `${base}/channels/web/releases/${release.id}/criteria`),
      publication: await db.workspacePublications.getPublication('publication'),
      rule: await db.rules.getRule('default', derived.id)
    });
    // They read the same before they are rewritten
    const old = await read();
    expect(old.view).toMatchObject({
      record_filter: all(drafts),
      list_options: { locale: 'en', completeness_channel: 'web' }
    });
    expect(old.category?.rule).toEqual({
      entity_type_id: typeId,
      record_filter: { match: 'any', conditions: [drafts, { field: 'text', text: 'Oak' }] }
    });
    expect(old.publication?.selections).toEqual([
      byIds,
      { entity_type_id: typeId, record_filter: all(drafts) }
    ]);
    expect(old.rule?.definition).toEqual({
      record_filter: all(
        { field: 'family', op: 'any_of', values: family_ids },
        { field: 'attribute', op: 'is_empty', attribute_id: name }
      ),
      locales: ['*'],
      channels: ['*'],
      mode: 'fill_empty',
      output: 'write',
      runs: 'on_change',
      actions: [{ ...action, attribute_id: name }]
    });
    expect(await convertStoredFilters(db)).toBe(6);
    expect(await convertStoredFilters(db)).toBe(0);
    expect(await read()).toEqual(old);
    await reconcileWorkspace(db, 'default');
    expect((await membersOf(category.id)).toSorted()).toEqual([oak, bare].toSorted());

    const after = new Database((db as DatabaseAdapter & { serialize: () => Buffer }).serialize());
    const stored = after
      .prepare(
        'SELECT w.selection, r.resolved_criteria FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id'
      )
      .get() as Record<string, string>;
    const scored = all(drafts, { field: 'completeness', channel: '', locale: '', min: 0 });
    expect(JSON.parse(stored['selection']!)).toEqual({
      entity_type_id: typeId,
      record_filter: scored
    });
    expect(JSON.parse(stored['resolved_criteria']!)).toEqual({
      record_filter: scored,
      view_name: null,
      ...counts
    });
    expect(
      ['saved_view', 'workspace_publication'].map(table =>
        after.prepare(`SELECT updated_at FROM ${table}`).all()
      )
    ).toEqual(before);
    after.close();
  });
});

describe('rich text indexed with its markup', () => {
  it('is found by what is read once the server has started, which happens once', async () => {
    await seed(createSqliteDatabase(':memory:', migratedSqliteImage()));
    const value = '<p class="lead">Soft <b>wool</b></p>';
    await send('PUT', `${base}/entities/${oak}/values/${story}/*/*/*`, { value });
    await send('PUT', `${base}/entities/${bare}/values/${story}/*/*/*`, { value: '<p></p>' });
    const raw = new Database((db as DatabaseAdapter & { serialize: () => Buffer }).serialize());
    await db.core.close();

    // As it was indexed before; its key is the whole value
    const columns = 'workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel';
    const { last } = raw.prepare('SELECT MAX(id) AS last FROM search_value').get() as {
      last: number;
    };
    raw
      .prepare(`INSERT INTO search_value (${columns}, value_key, text)
        SELECT ${columns}, value_key, value_key FROM search_value WHERE attribute_id = ?`)
      .run(story);
    raw.prepare('DELETE FROM search_value WHERE attribute_id = ? AND id <= ?').run(story, last);
    const textFound = (text: string) =>
      raw.prepare('SELECT COUNT(*) FROM search_text WHERE search_text MATCH ?').pluck().get(text);
    expect(textFound('lead')).toBe(1);
    const migration = '../../db/migrations/146_rich_text_search.sqlite.sql';
    raw.exec(readFileSync(join(import.meta.dirname, migration), 'utf8'));
    expect(textFound('lead')).toBe(0);
    expect(textFound('Oak')).toBe(1);
    const image = raw.serialize();
    raw.close();

    await start(createSqliteDatabase(':memory:', image));
    const about = { field: 'attribute', attribute_id: story } as const;
    // Until then it is still known that there is a value
    expect(await search({ ...about, op: 'is_not_empty' })).toHaveLength(2);
    expect(await search({ ...about, op: 'contains', text: 'soft wool' })).toEqual([]);
    expect(await backfillRichTextSearch(db)).toBe(2);
    expect(await search({ ...about, op: 'contains', text: 'soft wool' })).toEqual([oak]);
    expect(await search({ ...about, op: 'contains', text: 'lead' })).toEqual([]);
    expect(await backfillRichTextSearch(db)).toBe(0);
  });
});

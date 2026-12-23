import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { etimRelease } from '@hyllahq/server/domain/categories/taxonomy/etimFixture';
import { createTaxonomyImportJob } from '@hyllahq/server/domain/categories/taxonomy/taxonomyImportJob';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

const V1 = `# Google_Product_Taxonomy_Version: 1
1 - Apparel
2 - Apparel > Outerwear
3 - Apparel > Outerwear > Coats & Jackets
4 - Apparel > Gaiters
5 - Apparel > Socks
`;
const V2 = `# Google_Product_Taxonomy_Version: 2
1 - Apparel
2 - Apparel > Outerwear
3 - Apparel > Outerwear > Coats & Jackets
6 - Apparel > Outerwear > Rain Jackets
7 - Apparel > Outerwear > Insulated Jackets
5 - Apparel > Crew Socks
8 - Apparel > Gaiter Covers
`;

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let product: string;
let variant: string;

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever the API answers
type Json = Record<string, any>;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Json>(method: string, path: string, body?: unknown, status?: number) => {
  const response = await call(method, path, body);
  const result = await response.json();
  if (status === undefined) expect(response.ok, JSON.stringify(result)).toBe(true);
  else expect(response.status, JSON.stringify(result)).toBe(status);
  return result as T;
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createTaxonomyImportJob(db), createDeliveryJob(db, config), createReleaseJob(db)],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const importFile = async (text: string, tree = 'google', source = 'google', language?: string) => {
  const form = new FormData();
  form.append('source', source);
  if (language) form.append('language', language);
  form.append('tree', tree);
  form.append('label', 'Google');
  form.append('file', new File([text], 'taxonomy.txt', { type: 'text/plain' }));
  const response = await app.request(`/api${base}/taxonomies/import`, {
    method: 'POST',
    headers: { cookie },
    body: form
  });
  const result = (await response.json()) as Json;
  if (response.status !== 202) return { status: response.status, ...result };
  await runJobs();
  return json('GET', `/taxonomies/imports/${result['job_id']}`);
};

const find = async (name: string) => {
  const [found] = await json<Json[]>(
    'GET',
    `/category-trees/google/search?query=${encodeURIComponent(name)}`
  );
  return found!;
};

const own = async (code: string) => {
  const category = await json('POST', '/category-trees/master/categories', {
    code,
    label: code
  });
  return category['id'] as string;
};

const exported = async () => {
  const rows = await json<Json[]>('GET', '/channels/web/export');
  return Object.fromEntries(rows.map(row => [row['entity_id'], row['category']?.external_id]));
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
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');

  const typeId = randomUUID();
  const familyId = randomUUID();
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
  const entity = async (parentId: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parentId,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  product = await entity(null);
  variant = await entity(product);
  await json('POST', '/category-trees', { code: 'master', label: 'Master', kind: 'master' });
});

afterEach(() => db.core.close());

describe('external taxonomies', () => {
  it('imports, maps, exports and moves to a new version', async () => {
    expect(await importFile(V1)).toMatchObject({ status: 'succeeded' });
    const coats = await find('coats');
    expect(coats['path']).toEqual(['Apparel', 'Outerwear', 'Coats & Jackets']);
    const gaiters = await find('gaiters');
    const socks = await find('socks');

    // Read only
    await json('PATCH', `/categories/${coats['id']}`, { label: 'Mine' }, 409);
    await json('POST', '/category-trees/google/categories', { code: 'x', label: 'X' }, 409);

    const jackets = await own('jackets');
    const accessories = await own('accessories');
    await json('PUT', `/categories/${jackets}/mappings/google`, { target_id: coats['id'] });
    await json('PUT', `/categories/${accessories}/mappings/google`, { target_id: gaiters['id'] });
    await json(
      'PUT',
      `/categories/${coats['id']}/mappings/google`,
      { target_id: coats['id'] },
      400
    );
    await json('POST', '/channels', {
      code: 'web',
      label: 'Web',
      syndication_level: 1,
      category_trees: [{ tree_code: 'google', role: 'classification' }]
    });
    await json('POST', `/entities/${product}/categories`, { category_id: jackets });
    expect(await exported()).toEqual({ [variant]: '3' });
    expect(await json('GET', `/entities/${variant}/channel-categories`)).toMatchObject([
      { origin: 'mapping', category: { external_id: '3' }, from: { id: jackets } }
    ]);

    // A record has one category of its own, which wins over the mapping
    await json('POST', `/entities/${product}/categories`, { category_id: socks['id'] });
    await json('POST', `/entities/${product}/categories`, { category_id: gaiters['id'] });
    expect(await exported()).toEqual({ [variant]: '4' });
    const placed = await json<Json[]>('GET', `/entities/${product}/categories`);
    expect(placed.map(c => c['external_id']).filter(Boolean)).toEqual(['4']);

    expect(await importFile(V2)).toMatchObject({ status: 'succeeded' });
    // What points to a removed category keeps working until it is moved
    expect(await exported()).toEqual({ [variant]: '4' });
    await json('POST', `/entities/${variant}/categories`, { category_id: gaiters['id'] }, 409);
    await json('PUT', `/categories/${jackets}/mappings/google`, { target_id: gaiters['id'] }, 409);

    const [summary] = await json<Json[]>('GET', '/category-trees/google/updates');
    expect(summary).toMatchObject({ from_version: '1', to_version: '2', open: 3 });
    const update = await json('GET', `/taxonomy-updates/${summary!['id']}`);
    const items = update['items'] as Json[];
    expect(items.map(item => item['kind']).sort()).toEqual([
      'added',
      'removed',
      'renamed',
      'split'
    ]);
    const split = items.find(item => item['kind'] === 'split')!;
    const removed = items.find(item => item['kind'] === 'removed')!;
    expect(split['affected']).toMatchObject([{ source: { id: jackets } }]);
    expect(removed['affected'].map((a: Json) => [a['source']?.id ?? null, a['products']])).toEqual([
      [accessories, 0],
      [null, 1]
    ]);
    const cover = removed['affected'][0].suggestions[0].category;
    expect(cover.external_id).toBe('8');

    const apply = `/taxonomy-updates/${summary!['id']}/apply`;
    await json(
      'POST',
      apply,
      { decisions: [{ category_id: gaiters['id'], source_id: null, target_id: null }] },
      400
    );
    expect(
      await json('POST', apply, {
        decisions: [
          { category_id: coats['id'], source_id: jackets, target_id: null },
          { category_id: gaiters['id'], source_id: accessories, target_id: cover.id },
          { category_id: gaiters['id'], source_id: null, target_id: cover.id }
        ]
      })
    ).toEqual({ mappings: 1, records: 1 });
    expect(await json('GET', '/category-trees/google/updates')).toMatchObject([{ open: 0 }]);
    expect(await exported()).toEqual({ [variant]: '8' });
  });

  it('holds back what lacks a required category from exports, deliveries and releases', async () => {
    await importFile(V1);
    const coats = await find('coats');
    const jackets = await own('jackets');
    await json('POST', `/entities/${product}/categories`, { category_id: jackets });
    const [entity] = await db.entities.getEntities('default', [product]);
    const bare = await json('POST', '/entities', { entity_type_id: entity!.entity_type_id });
    await json('POST', '/channels', { code: 'web', label: 'Web', requires_category: true }, 400);
    await json('POST', '/channels', {
      code: 'web',
      label: 'Web',
      syndication_level: 1,
      category_trees: [{ tree_code: 'google', role: 'classification' }]
    });
    expect(await exported()).toEqual({ [variant]: undefined, [bare['id']]: undefined });

    await json('PATCH', '/channels/web', { requires_category: true });
    await json('PATCH', '/channels/web', { category_trees: [] }, 400);
    expect(await exported()).toEqual({});
    const rowOf = async () =>
      (await json<Json[]>('GET', `/categories/${jackets}/channel-mappings`))[0]!;
    expect(await rowOf()).toMatchObject({
      channel: 'web',
      requires_category: true,
      held_back: 1,
      classification: { tree_code: 'google', target: null, from: null }
    });
    const readiness = async () =>
      (await json<Json>('GET', `/entities/${product}/readiness`))['channels'][0] as Json;
    expect(await readiness()).toMatchObject({
      status: 'blocked',
      issues: [{ code: 'category', severity: 'blocking', entity_ids: [variant] }]
    });

    await json('PUT', `/categories/${jackets}/mappings/google`, { target_id: coats['id'] });
    expect(await exported()).toEqual({ [variant]: '3' });
    expect(await rowOf()).toMatchObject({
      held_back: 0,
      classification: { target: { external_id: '3' }, from: null }
    });
    expect((await readiness())['issues']).toEqual([]);

    const target = await json('POST', '/channels/web/deliveries', {
      name: 'Download',
      method: 'file',
      locale: ''
    });
    const path = `/channels/web/deliveries/${target['id']}/runs`;
    await json('POST', `/channels/web/deliveries/${target['id']}/run`, {});
    // A release takes active records only
    for (const row of await db.entities.getEntities('default', [product, variant, bare['id']])) {
      await db.entities.updateEntity({ ...row, status: 'active' });
    }
    const release = await json('POST', '/channels/web/releases', {
      name: 'First',
      locale: '',
      selection: { entity_type_id: entity!.entity_type_id, ids: [product, bare['id']] }
    });
    await runJobs();
    await runJobs();
    const [run] = await json<Json[]>('GET', path);
    expect(run).toMatchObject({ status: 'succeeded', records: 1, rejected_records: 1 });
    const file = await json<Json[]>('GET', `${path}/${run!['id']}/file`);
    expect(file.map(row => row['entity_id'])).toEqual([variant]);
    expect(await json('GET', `/channels/web/releases/${release['id']}`)).toMatchObject({
      status: 'ready',
      records: 1,
      excluded_products: 1
    });

    // By criteria they count as not ready, whether or not the release asks for ready ones
    for (const ready of [false, true]) {
      const { id } = await json('POST', '/channels/web/releases', {
        name: `Criteria ${ready}`,
        locale: '',
        selection: { entity_type_id: entity!.entity_type_id, filter: {}, ready }
      });
      await runJobs();
      expect(await json('GET', `/channels/web/releases/${id}`)).toMatchObject({
        status: 'ready',
        records: 1,
        excluded_products: 1
      });
      expect(await json('GET', `/channels/web/releases/${id}/criteria`)).toMatchObject({
        counts: { matched: 2, ineligible: 0, not_ready: 1 }
      });
    }
  });

  it('carries the mappings, but not the taxonomy, with the model', async () => {
    await importFile(V1);
    const coats = await find('coats');
    const jackets = await own('jackets');
    await json('PUT', `/categories/${jackets}/mappings/google`, { target_id: coats['id'] });

    const document = await json('GET', '/model');
    expect(document['category_trees']).toContainEqual(
      expect.objectContaining({ code: 'google', source: 'google' })
    );
    expect(document['categories']).toEqual([expect.objectContaining({ code: 'jackets' })]);
    expect(document['category_mappings']).toEqual([
      { tree: 'master', category: 'jackets', target_tree: 'google', target: '3' }
    ]);

    await json('DELETE', `/categories/${jackets}/mappings/google`);
    const preview = await json('POST', '/model/preview', { document });
    expect(preview['problems']).toEqual([]);
    await json('POST', '/model/apply', { document, plan_hash: preview['plan_hash'] });
    expect(await json<Json[]>('GET', '/category-mappings')).toMatchObject([
      { source: { id: jackets }, target: { external_id: '3' } }
    ]);
  });

  it('refuses a wrong file and another tree, and ignores an unchanged one', async () => {
    expect(await importFile('a,b,c')).toMatchObject({ status: 400 });
    expect(await importFile(V1, 'master')).toMatchObject({ status: 409 });
    expect(await importFile(V1)).toMatchObject({ status: 'succeeded' });
    expect(await importFile(V1)).toMatchObject({ status: 'succeeded' });
    expect(await json('GET', '/category-trees/google/updates')).toEqual([]);
    await json('DELETE', '/category-trees/google');
  });

  it('imports an ETIM release with the features of its classes, and again in another language', async () => {
    expect(await importFile(etimRelease, 'etim', 'etim')).toMatchObject({ status: 'succeeded' });
    const [feature] = await db.etim.getClassFeatures('default', 'etim', 'EC000001');
    expect(feature).toMatchObject({
      feature_code: 'EF000001',
      label: 'Length',
      type: 'N',
      unit: { code: 'EU000001', abbreviation: 'mm' }
    });
    const features = await db.etim.getClassFeatures('default', 'etim', 'EC000001');
    expect(features.map(item => item.type)).toEqual(['N', 'A', 'L']);
    expect(features[1]?.values.map(value => value.label)).toEqual(['Red', 'Blue']);

    expect(await importFile(etimRelease, 'etim', 'etim', 'sv')).toMatchObject({
      status: 'succeeded'
    });
    expect((await db.etim.getClassFeatures('default', 'etim', 'EC000001'))[0]?.label).toBe('Längd');
    expect(await importFile(V1, 'etim', 'google')).toMatchObject({ status: 409 });
  });
});

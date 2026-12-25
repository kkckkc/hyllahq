import { randomUUID } from 'node:crypto';
import type { CategoryEntity } from '@hyllahq/api-types/categoriesContract';
import type { Capability } from '@hyllahq/api-types/permissions';
import type {
  ChannelMapping,
  RankedReplacement,
  TaxonomyUpdate
} from '@hyllahq/api-types/taxonomiesContract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import type { AiModel } from '../ai/aiModel';
import { reconcileWorkspace } from './smartCategories';
import { importTaxonomy } from './taxonomy/importTaxonomy';
import { parseGoogleTaxonomy } from './taxonomy/parseGoogle';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;
let product: string;

const makeApp = (serverConfig = config, aiModel?: AiModel) =>
  createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config: serverConfig,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(serverConfig.jwt),
    aiModel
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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const createTree = (
  code: string,
  kind = 'channel',
  cookie = admin,
  catalog_code: string | null = null
) => call('POST', `${base}/category-trees`, { code, label: code, kind, catalog_code }, cookie);

const createCategory = async (tree: string, code: string, parentId: string | null = null) => {
  const response = await call('POST', `${base}/category-trees/${tree}/categories`, {
    code,
    label: code,
    parent_id: parentId
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; parent_id: string | null };
};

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
  app = makeApp();
  admin = await login('admin');
  member = await login('member');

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
  product = randomUUID();
  await db.entities.createEntity({
    id: product,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
});

afterEach(() => db.core.close());

describe('taxonomy updates', () => {
  const release = (version: string, lines: string[]) =>
    db.core.transaction(tx =>
      importTaxonomy(
        tx,
        { workspaceId: 'default' },
        {
          workspaceId: 'default',
          treeCode: 'google',
          label: 'Google',
          source: 'google',
          parsed: parseGoogleTaxonomy(
            [`# Google_Product_Taxonomy_Version: ${version}`, ...lines].join('\n')
          ),
          hash: version,
          retireOldIdsOn: null,
          now: new Date()
        }
      )
    );

  it('combines semantic and deterministic suggestions, and only moves categories when reviewed', async () => {
    await createTree('master', 'master');
    const own = await createCategory('master', 'lighting');
    await release('1', ['1 - Flashlights', '2 - Flashlight accessories']);
    const old = (await db.categories.listCategories('default', 'google')).find(
      item => item.external_id === '1'
    )!;
    expect(
      (await call('PUT', `${base}/categories/${own.id}/mappings/google`, { target_id: old.id }))
        .status
    ).toBe(200);
    await db.categories.addToCategory('default', product, old.id, now);
    const { update_id } = await release('2', ['2 - Flashlight accessories', '3 - Torches']);
    const path = `${base}/taxonomy-updates/${update_id}`;
    const getUpdate = async (): Promise<TaxonomyUpdate> => (await call('GET', path)).json();
    const update = await getUpdate();
    const change = update.items.find(item => item.kind === 'removed')!;
    const input = { change_id: change.id, category_id: old.id };
    const suggest = (cookie = admin) => call('POST', `${path}/suggest-replacements`, input, cookie);
    expect(change.affected).toHaveLength(2);
    const [summary] = await (await call('GET', `${base}/category-trees/google/updates`)).json();
    expect(summary).toMatchObject({ id: update_id, to_version: '2', open: update.open });
    expect(update.open).toBe(2);
    expect(
      (await call('POST', `${base}/categories/${old.id}/move`, { parent_id: null, position: 0 }))
        .status
    ).toBe(409);
    expect(change.affected[0]!.suggestions.map(item => item.category.external_id)).toEqual(['2']);
    expect((await suggest()).status).toBe(400);

    let fail = false;
    let importWhileRanking: (() => Promise<unknown>) | undefined;
    const model = vi.fn<AiModel>(async ({ prompt }) => {
      if (fail) throw new Error('Model unavailable');
      await importWhileRanking?.();
      const key = prompt
        .split('\n')
        .find(line => line.includes('"path":["Torches"]'))
        ?.split('\t')[0];
      return JSON.stringify({ categories: [key, 'unknown', key] });
    });
    app = makeApp(
      loadServerConfig({ JWT_SECRET: 'x'.repeat(32), OPENAI_API_KEY: 'test-key' }),
      model
    );
    expect((await suggest(member)).status).toBe(403);
    await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
    expect(
      (await call('POST', `${path.replace(base, '/workspaces/other')}/suggest-replacements`, input))
        .status
    ).toBe(404);
    expect(model).not.toHaveBeenCalled();

    const aiConfig = {
      workspace_id: 'default',
      enabled: false,
      provider: 'openai' as const,
      api_key_enc: null,
      base_url: null,
      model: null,
      temperature: null,
      system_prompt: null,
      anomaly_check: false,
      anomaly_check_max_records: 200,
      updated_at: now
    };
    await db.ai.saveConfig(aiConfig);
    expect((await suggest()).status).toBe(400);
    expect(model).not.toHaveBeenCalled();
    await db.ai.saveConfig({ ...aiConfig, enabled: true });

    fail = true;
    expect((await suggest()).status).toBe(502);
    expect(await getUpdate()).toEqual(update);
    fail = false;
    const response = await suggest();
    expect(response.status, await response.clone().text()).toBe(200);
    const { suggestions } = (await response.json()) as { suggestions: RankedReplacement[] };
    expect(suggestions.map(item => [item.category.external_id, item.ai_recommended])).toEqual([
      ['3', true],
      ['2', false]
    ]);
    expect(suggestions[0]!.score).toBeLessThan(0.2);
    expect(await getUpdate()).toEqual(update);
    expect((await db.categories.listMappings('default'))[0]!.target_category_id).toBe(old.id);
    expect(await db.categories.listEntityIds('default', old.id)).toEqual([product]);

    const target = suggestions[0]!.category.id;
    expect(
      (
        await call('POST', `${path}/apply`, {
          decisions: change.affected.map(item => ({
            category_id: old.id,
            source_id: item.source?.id ?? null,
            target_id: target
          }))
        })
      ).status
    ).toBe(200);
    expect((await getUpdate()).open).toBe(0);
    expect((await db.categories.listMappings('default'))[0]!.target_category_id).toBe(target);
    expect(await db.categories.listEntityIds('default', target)).toEqual([product]);
    expect((await suggest()).status).toBe(409);

    // The next update retires the chosen category, while another import supersedes a ranking.
    const third = await release('3', ['2 - Flashlight accessories', '4 - Lanterns']);
    const thirdPath = `${base}/taxonomy-updates/${third.update_id}`;
    const thirdUpdate = (await (await call('GET', thirdPath)).json()) as TaxonomyUpdate;
    const thirdChange = thirdUpdate.items.find(item => item.kind === 'removed')!;
    importWhileRanking = () => release('4', ['2 - Flashlight accessories', '5 - Headlamps']);
    expect(
      (
        await call('POST', `${thirdPath}/suggest-replacements`, {
          change_id: thirdChange.id,
          category_id: target
        })
      ).status
    ).toBe(409);
  });

  it('makes splits and merges certain with a change list', async () => {
    await createTree('master', 'master');
    const own = [];
    const v1 = ['1 - Alpha', '2 - Beta', '3 - Gamma', '4 - Delta'];
    await release('1', v1);
    const idOf = async (external: string) =>
      (await db.categories.listCategories('default', 'google')).find(
        category => category.external_id === external
      )!.id;
    for (const external of ['1', '2', '3', '4']) {
      const category = await createCategory('master', `own${external}`);
      own.push(category.id);
      await call('PUT', `${base}/categories/${category.id}/mappings/google`, {
        target_id: await idOf(external)
      });
    }
    const { update_id } = await release('2', [
      '4 - Delta',
      '5 - Epsilon',
      '6 - Alpha tools',
      '7 - Eta'
    ]);
    const path = `${base}/taxonomy-updates/${update_id}`;
    const inferred = (await (await call('GET', path)).json()) as TaxonomyUpdate;
    expect(inferred.change_list).toBeNull();
    expect(inferred.items.some(item => item.exact)).toBe(false);

    const upload = (content: string, cookie = admin, to = path) => {
      const form = new FormData();
      form.append('file', new File([content], 'changes.csv', { type: 'text/csv' }));
      return app.request(`/api${to}/change-list`, {
        method: 'PUT',
        headers: { cookie },
        body: form
      });
    };
    // Delta still exists, but its products belong in Eta
    const list = 'old_id,new_id\n1,5\n1,6\n2,7\n3,7\n4,7\n99,7\n';
    expect((await upload(list, member)).status).toBe(403);
    expect((await call('DELETE', `${path}/change-list`, undefined, member)).status).toBe(403);
    await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
    expect((await upload(list, admin, path.replace(base, '/workspaces/other'))).status).toBe(404);

    const response = await upload(list);
    expect(response.status, await response.clone().text()).toBe(200);
    const update = (await response.json()) as TaxonomyUpdate;
    expect(await (await call('GET', path)).json()).toEqual(update);
    expect(update.change_list).toMatchObject({
      file_name: 'changes.csv',
      problems: [{ row: 7, old_id: '99', new_id: '7', reason: 'unknown_old_id' }]
    });
    const [split, merged] = update.items;
    expect([split!.kind, split!.exact, merged!.kind, merged!.exact]).toEqual([
      'split',
      true,
      'merged',
      true
    ]);
    // Both are offered, the most alike first and selected
    expect(split!.affected[0]!.suggestions.map(item => item.category.external_id)).toEqual([
      '6',
      '5'
    ]);
    expect(split!.affected[0]!.preselected).toEqual({ target_id: await idOf('6') });
    expect(merged!.affected.map(item => item.preselected)).toEqual(
      Array(3).fill({ target_id: await idOf('7') })
    );
    expect(update.open).toBe(4);
    const [summary] = await (await call('GET', `${base}/category-trees/google/updates`)).json();
    expect(summary).toMatchObject({ open: 4, changes: update.items.length });

    // A file that cannot be read leaves the list there is
    expect((await upload('from,to\n1,5\n')).status).toBe(400);
    expect(await (await call('GET', path)).json()).toEqual(update);

    // Staying is selected where the list keeps the category
    const staying = (await (await upload('old_id,new_id\n4,4|7\n')).json()) as TaxonomyUpdate;
    expect(staying.items[0]!.affected[0]!.preselected).toEqual({ target_id: null });

    const removed = await call('DELETE', `${path}/change-list`);
    expect(await removed.json()).toEqual(inferred);

    await upload(list);
    const decisions = update.items.flatMap(item =>
      item.affected.map(affected => ({
        category_id: affected.category.id,
        source_id: affected.source?.id ?? null,
        target_id: affected.preselected!.target_id
      }))
    );
    const applied = await call('POST', `${path}/apply`, { decisions });
    expect(await applied.json()).toEqual({ mappings: 4, records: 0 });
    expect(((await (await call('GET', path)).json()) as TaxonomyUpdate).open).toBe(0);
    const targets = new Map(
      (await db.categories.listMappings('default')).map(m => [m.category_id, m.target_category_id])
    );
    expect(own.map(id => targets.get(id))).toEqual([
      await idOf('6'),
      await idOf('7'),
      await idOf('7'),
      await idOf('7')
    ]);
  });
});

describe('category trees API', () => {
  it('creates, lists, updates and deletes trees', async () => {
    expect((await createTree('master', 'master')).status).toBe(201);
    expect((await createTree('google')).status).toBe(201);

    const list = await (await call('GET', `${base}/category-trees`, undefined, member)).json();
    expect(list.map((tree: { code: string }) => tree.code)).toEqual(['google', 'master']);

    const updated = await call('PATCH', `${base}/category-trees/google`, {
      label: 'Google'
    });
    expect((await updated.json()).label).toBe('Google');

    expect((await call('DELETE', `${base}/category-trees/google`)).status).toBe(200);
    expect((await call('GET', `${base}/category-trees/google/categories`)).status).toBe(404);
  });

  it('allows one master, which cannot be deleted', async () => {
    await createTree('master', 'master');
    expect((await createTree('second', 'master')).status).toBe(409);
    expect((await call('DELETE', `${base}/category-trees/master`)).status).toBe(409);
  });

  it('rejects a duplicate code and an unknown catalog', async () => {
    await createTree('google');
    expect((await createTree('google')).status).toBe(409);
    const response = await call('POST', `${base}/category-trees`, {
      code: 'web',
      label: 'Web',
      catalog_code: 'nope'
    });
    expect(response.status).toBe(400);
  });

  it('keeps the master out of catalogs', async () => {
    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'sweden',
      label: 'Sweden',
      created_at: new Date()
    });
    expect((await createTree('master', 'master', admin, 'sweden')).status).toBe(400);
    expect((await createTree('master', 'master')).status).toBe(201);
    const moved = await call('PATCH', `${base}/category-trees/master`, {
      catalog_code: 'sweden'
    });
    expect(moved.status).toBe(400);
  });

  it('lets channels use the trees of their catalog and of the workspace', async () => {
    for (const code of ['sweden', 'norway']) {
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code,
        label: code,
        created_at: new Date()
      });
    }
    await createTree('shared');
    await createTree('swedish', 'channel', admin, 'sweden');
    const channel = (body: Record<string, unknown>) =>
      call('POST', '/workspaces/default/channels', {
        label: body['code'],
        ...body
      });
    const link = (tree_code: string, role = 'navigation') => ({
      tree_code,
      role
    });

    // One tree can serve several channels, a channel can use several trees
    const web = await channel({
      code: 'web',
      catalog_code: 'sweden',
      category_trees: [link('swedish'), link('shared', 'classification')]
    });
    expect(web.status).toBe(201);
    expect((await web.json()).category_trees).toEqual([
      link('swedish'),
      link('shared', 'classification')
    ]);
    expect(
      (
        await channel({
          code: 'stores',
          catalog_code: 'sweden',
          category_trees: [link('swedish')]
        })
      ).status
    ).toBe(201);

    // A channel of another catalog or of the workspace cannot use a catalog's tree
    const other = await channel({
      code: 'fjord',
      catalog_code: 'norway',
      category_trees: [link('swedish')]
    });
    expect(other.status).toBe(400);
    expect((await channel({ code: 'plain', category_trees: [link('swedish')] })).status).toBe(400);
    expect((await channel({ code: 'plain', category_trees: [link('nope')] })).status).toBe(400);
    expect((await channel({ code: 'plain', category_trees: [link('shared')] })).status).toBe(201);

    // Moving a channel or a tree must not break a link
    const moveChannel = await call('PATCH', '/workspaces/default/channels/web', {
      catalog_code: 'norway'
    });
    expect(moveChannel.status).toBe(400);
    const moveTree = await call('PATCH', `${base}/category-trees/swedish`, {
      catalog_code: 'norway'
    });
    expect(moveTree.status).toBe(409);
    // A tree can move to the workspace, where every channel can use it
    const widen = await call('PATCH', `${base}/category-trees/swedish`, {
      catalog_code: null
    });
    expect((await widen.json()).catalog_code).toBeNull();

    // A tree a channel uses, and a catalog a tree belongs to, cannot be deleted
    expect((await call('DELETE', `${base}/category-trees/shared`)).status).toBe(409);
    await createTree('norwegian', 'channel', admin, 'norway');
    expect((await call('DELETE', '/workspaces/default/catalogs/norway')).status).toBe(409);
    expect((await call('DELETE', `${base}/category-trees/norwegian`)).status).toBe(200);
    expect((await call('DELETE', '/workspaces/default/catalogs/norway')).status).toBe(200);

    // Deleting a channel releases its trees
    expect((await call('DELETE', '/workspaces/default/channels/plain')).status).toBe(200);
    const replaced = await call('PATCH', '/workspaces/default/channels/web', {
      category_trees: []
    });
    expect((await replaced.json()).category_trees).toEqual([]);
  });

  it('places a category in several places of a navigation tree and counts what is held back', async () => {
    for (const [code, kind] of [['master', 'master'], ['site'], ['other']] as const) {
      expect((await createTree(code, kind)).status).toBe(201);
    }
    const clothes = await createCategory('master', 'clothes');
    const jackets = await createCategory('master', 'jackets', clothes.id);
    const men = await createCategory('site', 'men');
    const women = await createCategory('site', 'women');
    const elsewhere = await createCategory('other', 'elsewhere');
    const link = { tree_code: 'site', role: 'navigation' };
    for (const channel of [
      { code: 'web', category_trees: [link], requires_category: true },
      { code: 'app', category_trees: [link] },
      { code: 'print' }
    ]) {
      const response = await call('POST', `${base}/channels`, { label: channel.code, ...channel });
      expect(response.status).toBe(201);
    }
    await call('POST', `${base}/entities/${product}/categories`, { category_id: jackets.id });

    const place = (id: string, tree: string, target_ids: string[], cookie = admin) =>
      call('PUT', `${base}/categories/${id}/navigation-mappings/${tree}`, { target_ids }, cookie);
    const rowsOf = async (id: string, cookie = admin) => {
      const path = `${base}/categories/${id}/channel-mappings`;
      const rows = (await (await call('GET', path, undefined, cookie)).json()) as ChannelMapping[];
      return Object.fromEntries(rows.map(row => [row.channel, row]));
    };
    const exported = async () =>
      (await (await call('GET', `${base}/channels/web/export`)).json()) as unknown[];

    const before = await rowsOf(clothes.id, member);
    expect(before['web']).toMatchObject({ requires_category: true, held_back: 1 });
    expect(before['app']).toMatchObject({ requires_category: false, held_back: 0 });
    expect(before['print']).toMatchObject({ classification: null, navigation: [] });
    expect(await exported()).toEqual([]);

    // Only in a channel tree that is edited here, other than the category's own
    expect((await place(jackets.id, 'site', [men.id], member)).status).toBe(403);
    expect((await place(jackets.id, 'site', [elsewhere.id])).status).toBe(400);
    expect((await place(jackets.id, 'master', [clothes.id])).status).toBe(400);
    expect((await place(men.id, 'site', [women.id])).status).toBe(400);
    expect((await place(jackets.id, 'nope', [])).status).toBe(404);

    expect((await place(clothes.id, 'site', [women.id, men.id, men.id])).status).toBe(200);
    const inherited = (await rowsOf(jackets.id))['web']!;
    expect(inherited.held_back).toBe(0);
    expect(inherited.navigation[0]!.targets.map(target => target.id).toSorted()).toEqual(
      [men.id, women.id].toSorted()
    );
    expect(inherited.navigation[0]!.from?.id).toBe(clothes.id);
    expect(await exported()).toMatchObject([
      {
        entity_id: product,
        navigation_categories: [
          { tree_code: 'site', code: 'men', path: ['men'] },
          { tree_code: 'site', code: 'women', path: ['women'] }
        ]
      }
    ]);
    // Seen from the other end, only where the mapping is set, not where it is inherited
    const mappedFrom = async (id: string) =>
      (
        (await (await call('GET', `${base}/categories/${id}/mapped-from`)).json()) as {
          id: string;
        }[]
      ).map(source => source.id);
    expect(await mappedFrom(men.id)).toEqual([clothes.id]);
    expect(await mappedFrom(jackets.id)).toEqual([]);
    expect((await rowsOf(men.id))['web']!.navigation).toMatchObject([
      { mappable: false, from: null, targets: [] }
    ]);

    // Without a mapping, a record placed in the tree itself is not held back
    expect((await place(clothes.id, 'site', [])).status).toBe(200);
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(1);
    await call('POST', `${base}/entities/${product}/categories`, { category_id: men.id });
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(0);
    await call('DELETE', `${base}/entities/${product}/categories/${men.id}`);
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(1);

    // Nor does one count that the channel is not sent: in another catalog, or archived
    await call('POST', `${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
    await call('PATCH', `${base}/channels/web`, { catalog_code: 'sweden' });
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(0);
    await call('PATCH', `${base}/channels/web`, { catalog_code: null });
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(1);
    // Someone who sees only another catalog is not told of it
    const user = (await db.auth.getUserByUsername('member'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      now
    );
    expect((await rowsOf(clothes.id, member))['web']!.held_back).toBe(0);
    const entity = (await db.entities.getEntity('default', product))!;
    await db.entities.updateEntity({ ...entity, status: 'archived' });
    expect((await rowsOf(clothes.id))['web']!.held_back).toBe(0);
  });

  it('lets only administrators change trees and categories', async () => {
    expect((await createTree('google', 'channel', member)).status).toBe(403);
    await createTree('google');
    const response = await call(
      'POST',
      `${base}/category-trees/google/categories`,
      { code: 'a', label: 'A' },
      member
    );
    expect(response.status).toBe(403);
    expect(
      (await call('GET', `${base}/category-trees/google/categories`, undefined, member)).status
    ).toBe(200);
  });

  it('refuses to delete a tree that has categories', async () => {
    await createTree('google');
    await createCategory('google', 'a');
    expect((await call('DELETE', `${base}/category-trees/google`)).status).toBe(409);
  });
});

describe('categories API', () => {
  it('builds a nested tree and rejects a parent from another tree', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const root = await createCategory('master', 'garden');
    const child = await createCategory('master', 'tools', root.id);
    expect(child.parent_id).toBe(root.id);

    const crossTree = await call('POST', `${base}/category-trees/google/categories`, {
      code: 'x',
      label: 'X',
      parent_id: root.id
    });
    expect(crossTree.status).toBe(400);
    expect((await createCategory('google', 'garden')).id).not.toBe(root.id);
  });

  it('gives the labels and ids of the path to a category', async () => {
    await createTree('master', 'master');
    const root = await createCategory('master', 'apparel');
    const middle = await createCategory('master', 'feet', root.id);
    const leaf = await createCategory('master', 'socks', middle.id);
    const place = {
      id: leaf.id,
      path: ['apparel', 'feet', 'socks'],
      path_ids: [root.id, middle.id, leaf.id]
    };
    const one = await call('GET', `${base}/categories/${leaf.id}`);
    expect(await one.json()).toMatchObject(place);
    const found = await call('GET', `${base}/category-trees/master/search?query=SOCK`);
    expect(await found.json()).toMatchObject([place]);
  });

  it('moves a subtree and rejects cycles', async () => {
    await createTree('master', 'master');
    const a = await createCategory('master', 'a');
    const b = await createCategory('master', 'b', a.id);
    const c = await createCategory('master', 'c', b.id);

    expect(
      (
        await call('POST', `${base}/categories/${a.id}/move`, {
          parent_id: c.id
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', `${base}/categories/${a.id}/move`, {
          parent_id: a.id
        })
      ).status
    ).toBe(409);
    const moved = await call('POST', `${base}/categories/${c.id}/move`, {
      parent_id: null
    });
    expect(moved.status).toBe(200);
    expect((await moved.json()).parent_id).toBeNull();
  });

  it('moves to a position, numbering siblings that share an order', async () => {
    await createTree('master', 'master');
    const parent = await createCategory('master', 'parent');
    const a = await createCategory('master', 'a', parent.id);
    const b = await createCategory('master', 'b', parent.id);
    const c = await createCategory('master', 'c', parent.id);
    const other = await createCategory('master', 'other');
    const move = (id: string, body: object, cookie = admin) =>
      call('POST', `${base}/categories/${id}/move`, body, cookie);
    const under = async (id: string) =>
      (await db.categories.listCategories('default', 'master'))
        .filter(category => category.parent_id === id)
        .map(category => [category.code, category.sort_order]);

    const moved = await move(c.id, { parent_id: parent.id, position: 0 });
    expect(await moved.json()).toMatchObject({ id: c.id, sort_order: 0 });
    expect(await under(parent.id)).toEqual([
      ['c', 0],
      ['a', 1],
      ['b', 2]
    ]);

    await move(other.id, { parent_id: parent.id, position: 1 });
    await move(c.id, { parent_id: parent.id, position: 99 });
    expect((await under(parent.id)).map(([code]) => code)).toEqual(['other', 'a', 'b', 'c']);

    // Without a position the order is left alone
    const last = await move(b.id, { parent_id: a.id });
    expect(await last.json()).toMatchObject({ parent_id: a.id, sort_order: 2 });

    const before = await under(parent.id);
    expect((await move(a.id, { parent_id: parent.id, position: 0 }, member)).status).toBe(403);
    expect((await move(a.id, { parent_id: parent.id, position: -1 })).status).toBe(400);
    expect(await under(parent.id)).toEqual(before);
  });

  it('rejects a move to another tree', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const a = await createCategory('master', 'a');
    const other = await createCategory('google', 'b');
    const response = await call('POST', `${base}/categories/${a.id}/move`, {
      parent_id: other.id
    });
    expect(response.status).toBe(400);
  });

  it('updates a category and refuses to delete one in use', async () => {
    await createTree('master', 'master');
    const parent = await createCategory('master', 'parent');
    const child = await createCategory('master', 'child', parent.id);

    const updated = await call('PATCH', `${base}/categories/${child.id}`, {
      label: 'Child',
      sort_order: 3
    });
    expect(await updated.json()).toMatchObject({
      label: 'Child',
      sort_order: 3
    });

    expect((await call('DELETE', `${base}/categories/${parent.id}`)).status).toBe(409);
    expect((await call('DELETE', `${base}/categories/${child.id}`)).status).toBe(200);
    expect((await call('DELETE', `${base}/categories/${parent.id}`)).status).toBe(200);
  });
});

describe('classification API', () => {
  it('places a product in categories of several trees', async () => {
    await createTree('master', 'master');
    await createTree('google');
    const shoes = await createCategory('master', 'shoes');
    const apparel = await createCategory('google', 'apparel');

    for (const category of [shoes, apparel]) {
      const response = await call('POST', `${base}/entities/${product}/categories`, {
        category_id: category.id
      });
      expect(response.status).toBe(200);
    }

    const list = await (
      await call('GET', `${base}/entities/${product}/categories`, undefined, member)
    ).json();
    expect(list.map((item: { tree_code: string }) => item.tree_code)).toEqual(['google', 'master']);

    const entities = await (
      await call('GET', `${base}/categories/${shoes.id}/entities`, undefined, member)
    ).json();
    // The product has no text value, so it is titled by its id; a viewer cannot change it
    expect(entities).toMatchObject({
      total: 1,
      items: [
        {
          entity: { id: product },
          title: product,
          variant: false,
          editable: false,
          also_in: [
            { id: apparel.id, tree_code: 'google', tree_label: 'google', path: ['apparel'] }
          ]
        }
      ]
    });
  });

  describe('the records of a category', () => {
    const addRecord = async (parentId: string | null = null) => {
      const id = randomUUID();
      await db.entities.createEntity({
        ...(await db.entities.getEntity('default', product))!,
        id,
        parent_id: parentId
      });
      return id;
    };
    const listed = async (id: string, query = '', cookie = admin) => {
      const response = await call(
        'GET',
        `${base}/categories/${id}/entities${query}`,
        undefined,
        cookie
      );
      expect(response.status).toBe(200);
      return (await response.json()) as { items: CategoryEntity[]; total: number };
    };
    const idsOf = ({ items }: { items: CategoryEntity[] }) => items.map(({ entity }) => entity.id);
    const place = (entity: string, category: string, seconds = 0) =>
      db.categories.addToCategory(
        'default',
        entity,
        category,
        new Date(now.getTime() + seconds * 1000)
      );
    const editorWith = async (username: string, catalogs: string[]) => {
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
        [{ role_id: 'editor', catalogs, locales: [], attribute_groups: [] }],
        now
      );
      return login(username);
    };

    it('pages through those placed in the category itself, with names and identifiers', async () => {
      await createTree('master', 'master');
      const garden = await createCategory('master', 'garden');
      const tools = await createCategory('master', 'tools', garden.id);
      const variant = await addRecord(product);
      const below = await addRecord();
      const entity = (await db.entities.getEntity('default', product))!;

      const name = randomUUID();
      await db.attributes.createAttribute({
        id: name,
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text',
        config: {},
        localizable: false,
        scopable: false,
        key_attribute: true,
        overridable: true,
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        archived: false,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      const groupId = randomUUID();
      await db.attributes.createGroup({
        id: groupId,
        workspace_id: 'default',
        code: 'basics',
        label: 'Basics',
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.attributes.setAttributeGroups('default', name, [groupId]);
      await db.entities.setFamilyGroups('default', entity.family_id, [groupId]);
      const saved = await call('PUT', `${base}/entities/${product}/values/${name}/*/*/*`, {
        value: 'Spade'
      });
      expect(saved.status, await saved.clone().text()).toBe(200);
      await db.entities.createIdentifierType({
        workspace_id: 'default',
        entity_type_id: entity.entity_type_id,
        code: 'sku',
        label: 'SKU',
        format: 'text'
      });
      await db.entities.setPrimaryIdentifier('default', entity.entity_type_id, {
        kind: 'identifier_type',
        code: 'sku'
      });
      const identified = await call('POST', `${base}/entities/${product}/identifiers`, {
        system: 'sku',
        identifier: 'SP-1'
      });
      expect(identified.ok, await identified.clone().text()).toBe(true);

      await place(product, garden.id);
      await place(product, tools.id);
      await place(variant, garden.id, 1);
      await place(below, tools.id);

      const all = await listed(garden.id);
      expect(all.total).toBe(2);
      // The latest placed first, and a variant is named by its root
      expect(all.items).toMatchObject([
        { entity: { id: variant }, title: 'Spade', variant: true, also_in: [] },
        {
          entity: { id: product },
          title: 'Spade',
          identifier: 'SP-1',
          variant: false,
          editable: true,
          also_in: [{ id: tools.id, path: ['garden', 'tools'] }]
        }
      ]);
      const second = await listed(garden.id, '?limit=1&offset=1');
      expect([idsOf(second), second.total]).toEqual([[product], 2]);
      expect(await listed((await createCategory('master', 'empty')).id)).toEqual({
        items: [],
        total: 0
      });
      expect((await call('GET', `${base}/categories/${randomUUID()}/entities`)).status).toBe(404);
    });

    it('holds a user to their catalogs, and tells what they may change directly', async () => {
      await createTree('master', 'master');
      const garden = await createCategory('master', 'garden');
      const hidden = await addRecord();
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', product, 'sweden', now);
      await place(product, garden.id);
      await place(hidden, garden.id, 1);

      const swedish = await editorWith('swedish', ['sweden']);
      const seen = await listed(garden.id, '', swedish);
      expect([idsOf(seen), seen.total]).toEqual([[product], 1]);
      expect(seen.items[0]!.editable).toBe(true);
      expect((await listed(garden.id, '', member)).items.map(({ editable }) => editable)).toEqual([
        false,
        false
      ]);

      const policy = await call('PUT', `${base}/change-policy`, {
        role_ids: ['editor'],
        user_ids: [],
        attribute_group_ids: []
      });
      expect(policy.status, await policy.clone().text()).toBe(200);
      expect((await listed(garden.id, '', swedish)).items[0]!.editable).toBe(false);
    });
  });

  it('counts the products and variants in a category and those below it', async () => {
    await createTree('master', 'master');
    const garden = await createCategory('master', 'garden');
    const tools = await createCategory('master', 'tools', garden.id);
    const other = await createCategory('master', 'other');
    const [parent] = await db.entities.listEntities('default', {});
    const variant = randomUUID();
    await db.entities.createEntity({
      ...parent!,
      id: variant,
      parent_id: product,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    await call('POST', `${base}/entities/${product}/categories`, { category_id: tools.id });
    await call('POST', `${base}/entities/${variant}/categories`, { category_id: tools.id });

    const stats = async (id: string, cookie = admin) =>
      (await call('GET', `${base}/categories/${id}/stats`, undefined, cookie)).json();
    // The category above sees what is placed below it, counting a product once
    expect(await stats(garden.id)).toMatchObject({ products: 1, variants: 1, incomplete: 0 });
    expect(await stats(tools.id, member)).toMatchObject({ products: 1, variants: 1 });
    expect(await stats(other.id)).toMatchObject({ products: 0, variants: 0, incomplete: 0 });
    expect((await call('GET', `${base}/categories/${randomUUID()}/stats`)).status).toBe(404);
  });

  it('removes a placement and blocks non-administrators', async () => {
    await createTree('master', 'master');
    const shoes = await createCategory('master', 'shoes');
    const body = { category_id: shoes.id };
    expect(
      (await call('POST', `${base}/entities/${product}/categories`, body, member)).status
    ).toBe(403);
    await call('POST', `${base}/entities/${product}/categories`, body);
    const path = `${base}/entities/${product}/categories/${shoes.id}`;
    expect((await call('DELETE', path, undefined, member)).status).toBe(403);
    expect((await call('DELETE', path)).status).toBe(200);
    expect((await call('DELETE', path)).status).toBe(404);
  });

  it('reports an unknown entity or category', async () => {
    await createTree('master', 'master');
    const shoes = await createCategory('master', 'shoes');
    expect(
      (
        await call('POST', `${base}/entities/${randomUUID()}/categories`, {
          category_id: shoes.id
        })
      ).status
    ).toBe(404);
    expect(
      (
        await call('POST', `${base}/entities/${product}/categories`, {
          category_id: randomUUID()
        })
      ).status
    ).toBe(404);
  });
});

describe('smart categories', () => {
  const smart = async (tree: string, code: string, rule: unknown) =>
    call('POST', `${base}/category-trees/${tree}/categories`, { code, label: code, rule });

  it('follows its criteria when created, changed and reconciled', async () => {
    await createTree('master', 'master');
    const [type] = await db.entities.listEntityTypes('default');
    const rule = { entity_type_id: type!.id, status: 'active' };
    const created = await smart('master', 'active_products', rule);
    expect(created.status).toBe(201);
    const category = (await created.json()) as { id: string; rule: unknown };
    expect(category.rule).toEqual(rule);
    const members = async () =>
      (
        (await (await call('GET', `${base}/categories/${category.id}/entities`)).json()) as {
          items: CategoryEntity[];
        }
      ).items.map(({ entity }) => entity.id);
    // The only product is a draft
    expect(await members()).toEqual([]);

    await db.entities.updateEntity({
      ...(await db.entities.getEntity('default', product))!,
      status: 'active'
    });
    await reconcileWorkspace(db, 'default');
    expect(await members()).toEqual([product]);
    const placed = await call('GET', `${base}/entities/${product}/categories`);
    expect(((await placed.json()) as { rule: unknown }[])[0]!.rule).toEqual(rule);

    // A new rule takes effect at once
    const changed = await call('PATCH', `${base}/categories/${category.id}`, {
      rule: { ...rule, status: 'archived' }
    });
    expect(changed.status).toBe(200);
    expect(await members()).toEqual([]);

    // Manual again: nothing is taken away, and placing by hand works
    expect((await call('PATCH', `${base}/categories/${category.id}`, { rule: null })).status).toBe(
      200
    );
    expect(
      (await call('POST', `${base}/entities/${product}/categories`, { category_id: category.id }))
        .status
    ).toBe(200);
  });

  it('counts what a rule placed, and holds only records that can be categorized', async () => {
    await createTree('master', 'master');
    const [type] = await db.entities.listEntityTypes('default');
    const rule = { entity_type_id: type!.id };
    const { id } = (await (await smart('master', 'all', rule)).json()) as { id: string };
    const counts = await (await call('GET', `${base}/category-trees/master/counts`)).json();
    expect(counts).toEqual({
      categories: [{ category_id: id, entity_type_id: type!.id, count: 1 }],
      uncategorized: [{ entity_type_id: type!.id, count: 0 }]
    });
    // Its records would leave the bucket once placed, and then the category again
    expect((await smart('master', 'rest', { ...rule, uncategorized_tree: 'master' })).status).toBe(
      400
    );

    const setting = (can_be_categorized: boolean) =>
      call('PATCH', `${base}/entity-types/${type!.id}`, { can_be_categorized });
    expect((await setting(false)).status).toBe(409);
    // A rule that matches nothing yet does not hold the setting, and places nothing afterwards
    await call('PATCH', `${base}/categories/${id}`, { rule: { ...rule, status: 'active' } });
    expect((await setting(false)).status).toBe(200);
    await db.entities.updateEntity({
      ...(await db.entities.getEntity('default', product))!,
      status: 'active'
    });
    expect(await reconcileWorkspace(db, 'default')).toBe(0);
    expect((await smart('master', 'other', rule)).status).toBe(400);
  });

  /** Members of a category now, after what the job does. */
  const settledMembers = async (id: string) => {
    await reconcileWorkspace(db, 'default');
    return db.categories.listEntityIds('default', id);
  };

  const createLocales = async () => {
    for (const code of ['en', 'sv']) {
      await db.locales.createLocale({
        workspace_id: 'default',
        code,
        label: code,
        fallback_code: null,
        enabled: true,
        created_at: now
      });
    }
  };

  it('follows completeness, outdated translations and channel signals', async () => {
    await createTree('master', 'master');
    await createLocales();
    const channel = await call('POST', `${base}/channels`, {
      code: 'web',
      label: 'Web',
      locale_codes: ['en', 'sv']
    });
    expect(channel.status).toBe(201);
    const [type] = await db.entities.listEntityTypes('default');
    const create = async (code: string, criteria: Record<string, unknown>) => {
      const response = await smart('master', code, { entity_type_id: type!.id, ...criteria });
      expect(response.status).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };

    const incomplete = await create('incomplete', {
      completeness_channel: 'web',
      completeness_locale: 'en',
      completeness_max: 99
    });
    const score = (filled: number) =>
      db.completeness.replaceForEntity('default', product, [
        { channel: 'web', locale: 'en', required: 2, filled, missing: [] }
      ]);
    await score(1);
    expect(await settledMembers(incomplete)).toEqual([product]);
    await score(2);
    expect(await settledMembers(incomplete)).toEqual([]);

    const badlyRated = await create('badly_rated', {
      signal_channel: 'web',
      signal_kind: 'rating',
      signal_max: 3
    });
    const rate = (date: string, value: number) =>
      db.signals.upsertSignals([
        {
          workspace_id: 'default',
          entity_id: product,
          channel_code: 'web',
          locale: '',
          kind: 'rating',
          date,
          value_number: value,
          value_text: null,
          received_at: now
        }
      ]);
    await rate('2026-03-01', 2);
    expect(await settledMembers(badlyRated)).toEqual([product]);
    await rate('2026-03-02', 4.5);
    expect(await settledMembers(badlyRated)).toEqual([]);

    const outdated = await create('outdated', { outdated_locale: 'sv' });
    const group = (await (
      await call('POST', `${base}/attribute-groups`, { code: 'texts', label: 'Texts' })
    ).json()) as { id: string };
    const used = await call('PATCH', `${base}/entity-types/${type!.id}`, {
      base_group_ids: [group.id]
    });
    expect(used.status, await used.clone().text()).toBe(200);
    const attribute = (await (
      await call('POST', `${base}/attributes`, {
        code: 'title',
        label: 'Title',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group.id]
      })
    ).json()) as { id: string };
    const write = async (locale: string, value: string) => {
      const path = `${base}/entities/${product}/values/${attribute.id}/${locale}/*/*`;
      const response = await call('PUT', path, { value });
      expect(response.status, await response.clone().text()).toBe(200);
    };
    await write('en', 'Chair');
    // As a translation of the text as it is now
    const [candidate] = await db.values.listCandidates('default', [product]);
    const [version] = (
      (await (await call('GET', `${base}/entities/${product}/history`)).json()) as {
        items: { sequence: number }[];
      }
    ).items;
    await db.values.upsertCandidate({
      ...candidate!,
      locale: 'sv',
      value: 'Stol',
      source_locale: 'en',
      source_sequence: version!.sequence
    });
    expect(await settledMembers(outdated)).toEqual([]);
    await write('en', 'Armchair');
    expect(await settledMembers(outdated)).toEqual([product]);
  });

  it('brings its members to exports, and their coming and going to the history', async () => {
    await createTree('master', 'master');
    await createTree('site');
    const [type] = await db.entities.listEntityTypes('default');
    const { id } = (await (
      await smart('master', 'live', { entity_type_id: type!.id, status: 'active' })
    ).json()) as { id: string };
    const shelf = await createCategory('site', 'shelf');
    await call('PUT', `${base}/categories/${id}/navigation-mappings/site`, {
      target_ids: [shelf.id]
    });
    const channel = await call('POST', `${base}/channels`, {
      code: 'web',
      label: 'Web',
      category_trees: [{ tree_code: 'site', role: 'navigation' }],
      requires_category: true
    });
    expect(channel.status).toBe(201);
    const exported = async () =>
      (await (await call('GET', `${base}/channels/web/export`)).json()) as unknown[];
    const setStatus = async (status: 'draft' | 'active') =>
      db.entities.updateEntity({ ...(await db.entities.getEntity('default', product))!, status });

    expect(await exported()).toEqual([]);
    await setStatus('active');
    expect(await settledMembers(id)).toEqual([product]);
    expect(await exported()).toMatchObject([
      {
        entity_id: product,
        navigation_categories: [{ tree_code: 'site', code: 'shelf', path: ['shelf'] }]
      }
    ]);
    await setStatus('draft');
    expect(await settledMembers(id)).toEqual([]);
    expect(await exported()).toEqual([]);

    const history = (await (await call('GET', `${base}/entities/${product}/history`)).json()) as {
      items: { sequence: number; source: string; actor: string | null }[];
    };
    expect(history.items).toMatchObject([
      { source: 'rule', actor: null },
      { source: 'rule', actor: null }
    ]);
    const changes = await Promise.all(
      history.items.map(async ({ sequence }) => {
        const response = await call('GET', `${base}/entities/${product}/history/${sequence}`);
        return ((await response.json()) as { changes: unknown[] }).changes;
      })
    );
    const state = { tree_code: 'master', code: 'live', label: 'live' };
    // The latest first
    expect(changes).toEqual([
      [{ kind: 'category', target_key: id, old_value: state, new_value: null }],
      [{ kind: 'category', target_key: id, old_value: null, new_value: state }]
    ]);
  });

  it('previews no criteria about a locale the user cannot read', async () => {
    await createLocales();
    const [type] = await db.entities.listEntityTypes('default');
    const user = (await db.auth.getUserByUsername('member'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'viewer', catalogs: [], locales: ['en'], attribute_groups: [] }],
      now
    );
    const preview = async (rule: object, conditions: object[] = []) =>
      (
        await call(
          'POST',
          `${base}/category-rule-preview`,
          { rule: { entity_type_id: type!.id, ...rule }, conditions },
          member
        )
      ).status;
    const [en, sv] = [{ outdated_locale: 'en' }, { outdated_locale: 'sv' }];
    expect(await preview(en, [en])).toBe(200);
    expect(await preview(sv)).toBe(403);
    expect(await preview({ any_of: [en, sv] })).toBe(403);
    expect(await preview({}, [sv])).toBe(403);
  });

  it('refuses rules about categories or unknown types', async () => {
    await createTree('master', 'master');
    const [type] = await db.entities.listEntityTypes('default');
    expect(
      (await smart('master', 'cyclic', { entity_type_id: type!.id, category_ids: ['x'] })).status
    ).toBe(400);
    expect((await smart('master', 'unknown', { entity_type_id: randomUUID() })).status).toBe(400);
  });

  describe('overrides', () => {
    let id: string;
    let rule: { entity_type_id: string; status: string };

    beforeEach(async () => {
      await createTree('master', 'master');
      const [type] = await db.entities.listEntityTypes('default');
      // The product is a draft, so it does not match at first
      rule = { entity_type_id: type!.id, status: 'active' };
      id = ((await (await smart('master', 'live', rule)).json()) as { id: string }).id;
    });

    const setStatus = async (status: 'draft' | 'active') =>
      db.entities.updateEntity({ ...(await db.entities.getEntity('default', product))!, status });
    const add = (cookie = admin) =>
      call('POST', `${base}/entities/${product}/categories`, { category_id: id }, cookie);
    const remove = (cookie = admin) =>
      call('DELETE', `${base}/entities/${product}/categories/${id}`, undefined, cookie);
    const reasons = async () =>
      (
        (await (await call('GET', `${base}/entities/${product}/categories`)).json()) as {
          reason: string;
        }[]
      ).map(category => category.reason);
    const exclusions = async () =>
      (
        (await (await call('GET', `${base}/entities/${product}/category-exclusions`)).json()) as {
          id: string;
        }[]
      ).map(category => category.id);
    const members = async (state: 'included' | 'excluded', cookie = admin) => {
      const response = await call(
        'GET',
        `${base}/categories/${id}/members?state=${state}`,
        undefined,
        cookie
      );
      expect(response.status).toBe(200);
      return (await response.json()) as { items: Record<string, unknown>[]; total: number };
    };
    const override = async () =>
      (await db.categories.getOverride('default', id, product))?.kind ?? null;

    it('pins a record that does not match, and unpins it', async () => {
      expect((await remove()).status).toBe(404);
      expect((await add()).status).toBe(200);
      expect(await override()).toBe('pin');
      expect(await reasons()).toEqual(['pinned']);
      await reconcileWorkspace(db, 'default');
      expect(await members('included')).toMatchObject({
        total: 1,
        items: [{ entity: { id: product }, reason: 'pinned', editable: true, also_in: [] }]
      });

      expect((await remove()).status).toBe(200);
      expect(await override()).toBeNull();
      expect(await reasons()).toEqual([]);
      expect(await exclusions()).toEqual([]);
    });

    it('pins no record of a type that cannot be categorized, and a pin holds the setting', async () => {
      const setting = (can_be_categorized: boolean) =>
        call('PATCH', `${base}/entity-types/${rule.entity_type_id}`, { can_be_categorized });
      expect((await add()).status).toBe(200);
      expect((await setting(false)).status).toBe(409);
      expect((await remove()).status).toBe(200);
      expect((await setting(false)).status).toBe(200);
      expect((await add()).status).toBe(409);
      expect(await override()).toBeNull();
      expect(await reasons()).toEqual([]);
    });

    it('excludes a record that matches, and restores it', async () => {
      await setStatus('active');
      await reconcileWorkspace(db, 'default');
      // Adding what is there by the criteria stores nothing
      expect((await add()).status).toBe(200);
      expect(await override()).toBeNull();
      expect(await reasons()).toEqual(['rule']);

      expect((await remove()).status).toBe(200);
      await reconcileWorkspace(db, 'default');
      expect(await reasons()).toEqual([]);
      expect(await exclusions()).toEqual([id]);
      expect((await members('included')).total).toBe(0);
      expect(await members('excluded')).toMatchObject({
        total: 1,
        items: [{ entity: { id: product }, reason: 'excluded' }]
      });

      expect((await add()).status).toBe(200);
      expect(await override()).toBeNull();
      expect(await reasons()).toEqual(['rule']);
      expect((await members('excluded')).total).toBe(0);
    });

    it('places a match that is not there yet by rule, and restores one that no longer matches as pinned', async () => {
      await setStatus('active');
      expect((await add()).status).toBe(200);
      expect(await reasons()).toEqual(['rule']);
      expect((await remove()).status).toBe(200);
      await setStatus('draft');
      expect((await add()).status).toBe(200);
      expect(await reasons()).toEqual(['pinned']);
    });

    it('keeps a pin that comes to match, and excludes it when removed', async () => {
      await add();
      await setStatus('active');
      await add();
      expect(await override()).toBe('pin');
      expect((await remove()).status).toBe(200);
      expect(await override()).toBe('exclude');
      expect(await reasons()).toEqual([]);
    });

    it('keeps overrides when the rule changes, and drops them when it is manual again', async () => {
      const setRule = (next: unknown) => call('PATCH', `${base}/categories/${id}`, { rule: next });
      await add();
      expect((await setRule({ ...rule, status: 'archived' })).status).toBe(200);
      expect(await reasons()).toEqual(['pinned']);
      expect((await setRule({ ...rule, status: 'draft' })).status).toBe(200);
      await remove();
      expect((await setRule({ entity_type_id: rule.entity_type_id })).status).toBe(200);
      expect(await override()).toBe('exclude');
      expect(await reasons()).toEqual([]);

      expect((await setRule(null)).status).toBe(200);
      expect(await override()).toBeNull();
      expect((await add()).status).toBe(200);
      expect(await reasons()).toEqual(['manual']);
    });

    it('records who overrode what in the history of the record', async () => {
      await add();
      const [version] = (
        (await (await call('GET', `${base}/entities/${product}/history`)).json()) as {
          items: { sequence: number; actor: string }[];
        }
      ).items;
      expect(version!.actor).not.toBeNull();
      const { changes } = (await (
        await call('GET', `${base}/entities/${product}/history/${version!.sequence}`)
      ).json()) as { changes: unknown[] };
      expect(changes).toEqual([
        {
          kind: 'category_override',
          target_key: id,
          old_value: null,
          new_value: { override: 'pin', tree_code: 'master', code: 'live', label: 'live' }
        },
        expect.objectContaining({ kind: 'category', target_key: id, old_value: null })
      ]);
      await remove();
      const restored = await call(
        'POST',
        `${base}/entities/${product}/history/${version!.sequence}/restore`
      );
      expect(restored.status).toBe(200);
      expect(await override()).toBe('pin');
      expect(await reasons()).toEqual(['pinned']);
    });

    it('takes edit access to the record, and shows only records that may be seen', async () => {
      expect((await add(member)).status).toBe(403);
      await add();
      expect((await remove(member)).status).toBe(403);
      expect((await members('included', member)).items).toMatchObject([
        { entity: { id: product }, editable: false }
      ]);

      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      const user = (await db.auth.getUserByUsername('member'))!;
      await db.workspaces.setMemberGrants(
        'default',
        user.id,
        [{ role_id: 'editor', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
        new Date()
      );
      expect(await members('included', member)).toEqual({ items: [], total: 0 });
      await db.catalogs.addToCatalog('default', product, 'sweden', now);
      expect((await members('included', member)).items).toMatchObject([
        { entity: { id: product }, editable: true }
      ]);
    });

    it('goes when the category is deleted', async () => {
      await add();
      expect((await call('DELETE', `${base}/categories/${id}`)).status).toBe(200);
      expect(await db.categories.listOverridesForEntity('default', product)).toEqual([]);
    });
  });

  describe('created with exceptions', () => {
    let typeId: string;
    let matching: string;

    beforeEach(async () => {
      await createTree('master', 'master');
      const entity = (await db.entities.getEntity('default', product))!;
      typeId = entity.entity_type_id;
      matching = randomUUID();
      // The product is a draft, which the rule does not match
      await db.entities.createEntity({ ...entity, id: matching, status: 'active' });
    });

    const rule = () => ({ entity_type_id: typeId, status: 'active' });
    const create = (body: object, cookie = admin) =>
      call(
        'POST',
        `${base}/category-trees/master/categories`,
        { code: 'live', label: 'Live', rule: rule(), ...body },
        cookie
      );
    const members = async (id: string, state: 'included' | 'excluded') =>
      (
        (await (await call('GET', `${base}/categories/${id}/members?state=${state}`)).json()) as {
          items: { entity: { id: string }; reason: string }[];
        }
      ).items.map(({ entity, reason }) => [entity.id, reason]);
    const grant = async (capabilities: Capability[]) => {
      const roleId = randomUUID();
      await db.workspaces.createRole({
        id: roleId,
        workspace_id: 'default',
        label: roleId,
        description: '',
        is_system: false,
        capabilities,
        member_count: 0,
        created_at: now
      });
      const user = (await db.auth.getUserByUsername('member'))!;
      await db.workspaces.setMemberRoles('default', user.id, [roleId], now);
      return user.id;
    };

    it('has them in place at once, and keeps them', async () => {
      const response = await create({ pinned_ids: [product, product], excluded_ids: [matching] });
      expect(response.status).toBe(201);
      const { id } = (await response.json()) as { id: string };
      const expectInPlace = async () => {
        expect(await members(id, 'included')).toEqual([[product, 'pinned']]);
        expect(await members(id, 'excluded')).toEqual([[matching, 'excluded']]);
      };
      await expectInPlace();
      await reconcileWorkspace(db, 'default');
      await expectInPlace();

      const history = (await (await call('GET', `${base}/entities/${product}/history`)).json()) as {
        items: { sequence: number }[];
      };
      const { changes } = (await (
        await call('GET', `${base}/entities/${product}/history/${history.items[0]!.sequence}`)
      ).json()) as { changes: unknown[] };
      expect(changes).toEqual([
        expect.objectContaining({ kind: 'category_override', target_key: id, old_value: null }),
        expect.objectContaining({ kind: 'category', target_key: id, old_value: null })
      ]);
    });

    it('keeps out a record that only later comes to match', async () => {
      const response = await create({ excluded_ids: [product] });
      const { id } = (await response.json()) as { id: string };
      expect(await members(id, 'included')).toEqual([[matching, 'rule']]);
      await db.entities.updateEntity({
        ...(await db.entities.getEntity('default', product))!,
        status: 'active'
      });
      await reconcileWorkspace(db, 'default');
      expect(await members(id, 'included')).toEqual([[matching, 'rule']]);
    });

    it('refuses what cannot be an exception, and then creates nothing', async () => {
      expect((await create({ rule: null, pinned_ids: [product] })).status).toBe(400);
      expect((await create({ pinned_ids: [product], excluded_ids: [product] })).status).toBe(400);
      expect((await create({ pinned_ids: [product, randomUUID()] })).status).toBe(404);

      const other = randomUUID();
      const familyId = randomUUID();
      const type = (await db.entities.getEntityType('default', typeId))!;
      const entity = (await db.entities.getEntity('default', product))!;
      const [family] = await db.entities.listFamilies('default', typeId);
      await db.entities.createEntityType({
        ...type,
        id: other,
        code: 'brand',
        can_be_categorized: false
      });
      await db.entities.createFamily({ ...family!, id: familyId, entity_type_id: other });
      const brand = randomUUID();
      await db.entities.createEntity({
        ...entity,
        id: brand,
        entity_type_id: other,
        family_id: familyId
      });
      expect((await create({ pinned_ids: [brand] })).status).toBe(409);
      expect(await db.categories.listCategories('default', 'master')).toEqual([]);
    });

    it('takes the right to edit the records directly', async () => {
      const userId = await grant(['workspace.view', 'data.view', 'schema.edit']);
      expect((await create({ pinned_ids: [product] }, member)).status).toBe(403);
      expect((await create({ excluded_ids: [matching] }, member)).status).toBe(403);
      expect(await db.categories.listCategories('default', 'master')).toEqual([]);
      expect((await create({ code: 'plain' }, member)).status).toBe(201);

      await grant(['workspace.view', 'data.view', 'data.edit', 'schema.edit']);
      expect((await create({ pinned_ids: [product] }, member)).status).toBe(201);
      await db.changePolicy.setPolicy('default', {
        role_ids: [],
        user_ids: [userId],
        attribute_group_ids: []
      });
      expect((await create({ code: 'more', pinned_ids: [product] }, member)).status).toBe(403);
      expect(await db.categories.listCategories('default', 'master')).toHaveLength(2);
    });

    it('previews what the exceptions change, as far as the user may see', async () => {
      const preview = async (body: object, cookie = admin) => {
        const response = await call(
          'POST',
          `${base}/category-rule-preview`,
          { rule: rule(), ...body },
          cookie
        );
        expect(response.status).toBe(200);
        return response.json();
      };
      expect(await preview({})).toMatchObject({ total: 1, pinned_extra: 0, excluded_matches: 0 });
      const both = { pinned_ids: [product], excluded_ids: [matching] };
      expect(await preview(both)).toMatchObject({
        total: 1,
        pinned_extra: 1,
        excluded_matches: 1
      });
      // Exceptions that agree with the rule change nothing
      expect(await preview({ pinned_ids: [matching], excluded_ids: [product] })).toMatchObject({
        total: 1,
        pinned_extra: 0,
        excluded_matches: 0
      });

      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      const user = (await db.auth.getUserByUsername('member'))!;
      await db.workspaces.setMemberGrants(
        'default',
        user.id,
        [{ role_id: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
        now
      );
      expect(await preview(both, member)).toMatchObject({
        total: 0,
        pinned_extra: 0,
        excluded_matches: 0
      });
    });
  });

  it('previews the matches by status and identifier, as far as the user may see them', async () => {
    const entity = (await db.entities.getEntity('default', product))!;
    const add = async (status: 'draft' | 'active' | 'archived') => {
      const id = randomUUID();
      await db.entities.createEntity({ ...entity, id, status });
      return id;
    };
    const active = await add('active');
    await add('active');
    await add('archived');
    type Preview = {
      total: number;
      status_counts: Record<string, number>;
      sample: { id: string; identifier?: string }[];
    };
    const preview = async (rule: object = {}, cookie = admin) => {
      const response = await call(
        'POST',
        `${base}/category-rule-preview`,
        { rule: { entity_type_id: entity.entity_type_id, ...rule } },
        cookie
      );
      expect(response.status).toBe(200);
      return (await response.json()) as Preview;
    };

    const plain = await preview();
    expect(plain).toMatchObject({
      total: 4,
      status_counts: { draft: 1, active: 2, archived: 1 }
    });
    expect(plain.sample.every(item => !('identifier' in item))).toBe(true);
    // Only the status asked for counts
    expect(await preview({ status: 'active' })).toMatchObject({
      total: 2,
      status_counts: { draft: 0, active: 2, archived: 0 }
    });

    await db.entities.createIdentifierType({
      workspace_id: 'default',
      entity_type_id: entity.entity_type_id,
      code: 'sku',
      label: 'SKU',
      format: 'text'
    });
    await db.entities.setPrimaryIdentifier('default', entity.entity_type_id, {
      kind: 'identifier_type',
      code: 'sku'
    });
    const identified = await call('POST', `${base}/entities/${active}/identifiers`, {
      system: 'sku',
      identifier: 'SP-1'
    });
    expect(identified.ok).toBe(true);
    const { sample } = await preview();
    expect(sample.find(item => item.id === active)?.identifier).toBe('SP-1');
    expect(sample.find(item => item.id === product)).not.toHaveProperty('identifier');

    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'sweden',
      label: 'Sweden',
      created_at: now
    });
    await db.catalogs.addToCatalog('default', active, 'sweden', now);
    const user = (await db.auth.getUserByUsername('member'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      now
    );
    expect(await preview({}, member)).toMatchObject({
      total: 1,
      status_counts: { draft: 0, active: 1, archived: 0 },
      sample: [{ id: active, identifier: 'SP-1' }]
    });
  });

  it('refuses criteria that mix all and any, and any of nothing or of several at once', async () => {
    await createTree('master', 'master');
    const [type] = await db.entities.listEntityTypes('default');
    const about = { entity_type_id: type!.id };
    for (const rule of [
      { ...about, status: 'active', any_of: [{ status: 'draft' }] },
      { ...about, any_of: [] },
      { ...about, any_of: [{ status: 'draft', q: 'shoes' }] },
      { ...about, any_of: [{ category_ids: ['x'] }] }
    ]) {
      expect((await smart('master', 'bad', rule)).status).toBe(400);
    }
  });

  it('matches any of its criteria, and variants instead of the records above them', async () => {
    await createTree('master', 'master');
    const root = (await db.entities.getEntity('default', product))!;
    const add = async (overrides: Partial<typeof root>) => {
      const id = randomUUID();
      await db.entities.createEntity({ ...root, id, ...overrides });
      return id;
    };
    const active = await add({ status: 'active' });
    const archived = await add({ status: 'archived' });
    const variant = await add({ parent_id: product, status: 'active' });
    const draftVariant = await add({ parent_id: product });
    const about = { entity_type_id: root.entity_type_id };
    const either = { any_of: [{ status: 'active' }, { status: 'archived' }] };
    const create = async (code: string, rule: object) => {
      const response = await smart('master', code, rule);
      expect(response.status).toBe(201);
      const category = (await response.json()) as { id: string; rule: unknown };
      expect(category.rule).toEqual(rule);
      return category.id;
    };
    const members = async (id: string, state = 'included') =>
      (
        (await (await call('GET', `${base}/categories/${id}/members?state=${state}`)).json()) as {
          items: { entity: { id: string }; reason: string }[];
        }
      ).items
        .map(item => `${item.entity.id} ${item.reason}`)
        .toSorted();

    const any = await create('any', { ...about, ...either });
    expect(await members(any)).toEqual([`${active} rule`, `${archived} rule`].toSorted());

    const variants = await create('variants', { ...about, applies_to: 'variants', ...either });
    expect(await members(variants)).toEqual([`${variant} rule`]);
    const place = (id: string) =>
      call('POST', `${base}/entities/${id}/categories`, { category_id: variants });
    // A record above the variants does not match the rule, so it is pinned
    for (const id of [draftVariant, active]) expect((await place(id)).status).toBe(200);
    expect(
      (await call('DELETE', `${base}/entities/${variant}/categories/${variants}`)).status
    ).toBe(200);
    await reconcileWorkspace(db, 'default');
    expect(await members(variants)).toEqual(
      [`${draftVariant} pinned`, `${active} pinned`].toSorted()
    );
    expect(await members(variants, 'excluded')).toEqual([`${variant} excluded`]);

    const response = await call('POST', `${base}/category-rule-preview`, {
      rule: { ...about, applies_to: 'variants', ...either },
      conditions: [{ status: 'draft' }, { status: 'archived' }, { status: 'active' }]
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      total: 1,
      status_counts: { draft: 0, active: 1, archived: 0 },
      condition_counts: [1, 0, 1],
      sample: [{ id: variant }]
    });

    // Exceptions given on creating are held to the variants as well
    const exceptions = { pinned_ids: [draftVariant], excluded_ids: [variant] };
    const rule = { ...about, applies_to: 'variants', ...either };
    const previewed = await call('POST', `${base}/category-rule-preview`, { rule, ...exceptions });
    expect(await previewed.json()).toMatchObject({
      total: 1,
      pinned_extra: 1,
      excluded_matches: 1
    });
    const created = await call('POST', `${base}/category-trees/master/categories`, {
      code: 'excepted',
      label: 'Excepted',
      rule,
      ...exceptions
    });
    expect(created.status).toBe(201);
    const { id: excepted } = (await created.json()) as { id: string };
    expect(await members(excepted)).toEqual([`${draftVariant} pinned`]);
    expect(await members(excepted, 'excluded')).toEqual([`${variant} excluded`]);
  });

  it('previews the matches and deletes together with its records', async () => {
    await createTree('master', 'master');
    const [type] = await db.entities.listEntityTypes('default');
    const preview = await call('POST', `${base}/category-rule-preview`, {
      rule: { entity_type_id: type!.id }
    });
    expect(await preview.json()).toMatchObject({
      total: 1,
      status_counts: { draft: 1, active: 0, archived: 0 },
      sample: [{ id: product, title: null }]
    });
    const category = (await (
      await smart('master', 'all', { entity_type_id: type!.id })
    ).json()) as {
      id: string;
    };
    expect((await call('DELETE', `${base}/categories/${category.id}`)).status).toBe(200);
  });
});

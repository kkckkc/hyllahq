import { flatSearch } from './flatSearch';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CategoryDb, CategoryTreeDb } from '../../domain/categories/db/categoriesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`categories (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityTypeId: string;
    let familyId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      entityTypeId = randomUUID();
      familyId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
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
        entity_type_id: entityTypeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
    });

    afterEach(() => dispose());

    const entity = async (parentId: string | null = null) => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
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

    const tree = async (
      code: string,
      kind: CategoryTreeDb['kind'] = 'channel',
      catalogCode: string | null = null
    ) => {
      const created: CategoryTreeDb = {
        workspace_id: 'default',
        code,
        label: code,
        kind,
        catalog_code: catalogCode,
        source: null,
        source_version: null,
        source_hash: null,
        retire_old_ids_on: null,
        created_at: now
      };
      await db.categories.createTree(created);
      return created;
    };

    const category = async (
      treeCode: string,
      code: string,
      parentId: string | null = null,
      sortOrder = 0,
      label = code
    ) => {
      const created: CategoryDb = {
        workspace_id: 'default',
        id: randomUUID(),
        tree_code: treeCode,
        parent_id: parentId,
        code,
        label,
        sort_order: sortOrder,
        external_id: null,
        retired_at: null,
        rule: null,
        created_at: now
      };
      await db.categories.createCategory(created);
      return created.id;
    };

    it('counts records once in each category and those above, and those in none', async () => {
      await tree('master', 'master');
      await tree('web');
      const top = await category('master', 'top');
      const sub = await category('master', 'sub', top);
      const deep = await category('master', 'deep', sub);
      const other = await category('web', 'other');
      const [both, parent, elsewhere] = [await entity(), await entity(), await entity()];
      const variant = await entity(parent);
      const place = (id: string, categoryId: string) =>
        db.categories.addToCategory('default', id, categoryId, now);
      await place(both, top);
      await place(both, deep);
      await place(variant, deep);
      await place(elsewhere, other);
      const count = async (code: string, in_catalogs?: string[]) => {
        const counts = await db.categories.countByCategory('default', code, { in_catalogs });
        return {
          categories: Object.fromEntries(
            counts.categories.map(row => [row.category_id, row.count])
          ),
          uncategorized: counts.uncategorized.map(row => row.count)
        };
      };
      expect(await db.categories.countPlaced('default', entityTypeId)).toBe(3);
      // The type cannot be categorized until it says so
      expect(await count('master')).toEqual({ categories: {}, uncategorized: [] });

      await db.entities.updateEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        can_be_categorized: true,
        updated_at: now
      });
      expect(await count('master')).toEqual({
        categories: { [top]: 2, [sub]: 2, [deep]: 2 },
        uncategorized: [1]
      });
      expect(await count('web')).toEqual({ categories: { [other]: 1 }, uncategorized: [2] });
      const search = (uncategorized_tree: string) =>
        db.entities.searchEntityIds(
          'default',
          flatSearch({
            entity_type_id: entityTypeId,
            uncategorized_tree
          })
        );
      expect(await search('master')).toEqual([elsewhere]);
      expect(await search('web')).toEqual([both, parent].toSorted());
      expect(await search('gone')).toEqual([]);

      // Held to a catalog, only its records are counted
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      expect(await count('master', ['shop'])).toEqual({ categories: {}, uncategorized: [0] });
      await db.catalogs.addToCatalog('default', parent, 'shop', now);
      expect(await count('master', ['shop'])).toEqual({
        categories: { [top]: 1, [sub]: 1, [deep]: 1 },
        uncategorized: [0]
      });
    });

    it('holds a master taxonomy and any number of other trees', async () => {
      await tree('master', 'master');
      await tree('google');
      await tree('amazon');
      const trees = await db.categories.listTrees('default');
      expect(trees.map(item => item.code)).toEqual(['amazon', 'google', 'master']);
      expect(trees[2]?.created_at).toEqual(now);
    });

    it('allows only one master tree and unique tree codes', async () => {
      await tree('master', 'master');
      expect(await codeOf(tree('other_master', 'master'))).toBe('unique');
      await tree('google');
      expect(await codeOf(tree('google'))).toBe('unique');
    });

    it('ties a tree to a known catalog only, and never the master', async () => {
      expect(await codeOf(tree('sweden_tree', 'channel', 'nope'))).toBe('foreign');
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      expect((await tree('sweden_tree', 'channel', 'sweden')).catalog_code).toBe('sweden');
      expect((await db.categories.getTree('default', 'sweden_tree'))?.catalog_code).toBe('sweden');
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);
      expect(await codeOf(tree('master', 'master', 'sweden'))).toBe('check');
    });

    it('lets several channels share a tree, each for its own role', async () => {
      await tree('shop');
      await tree('google');
      for (const code of ['web', 'app']) {
        await db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          locale_codes: [],
          catalog_code: null,
          category_trees:
            code === 'web'
              ? [
                  { tree_code: 'shop', role: 'navigation' },
                  { tree_code: 'google', role: 'classification' }
                ]
              : [{ tree_code: 'shop', role: 'navigation' }],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      }
      expect((await db.locales.getChannel('default', 'web'))?.category_trees).toEqual([
        { tree_code: 'google', role: 'classification' },
        { tree_code: 'shop', role: 'navigation' }
      ]);
      const listed = await db.locales.listChannels('default');
      expect(listed.map(c => [c.code, c.category_trees.length])).toEqual([
        ['app', 1],
        ['web', 2]
      ]);

      // The links are replaced, and a repeated tree and role is kept once
      await db.locales.updateChannel('default', 'web', {
        label: 'web',
        catalog_code: null,
        locale_codes: [],
        category_trees: [
          { tree_code: 'shop', role: 'navigation' },
          { tree_code: 'shop', role: 'navigation' },
          { tree_code: 'shop', role: 'classification' }
        ],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: []
      });
      expect((await db.locales.getChannel('default', 'web'))?.category_trees).toEqual([
        { tree_code: 'shop', role: 'classification' },
        { tree_code: 'shop', role: 'navigation' }
      ]);
    });

    it('refuses a link to an unknown tree and keeps a tree that a channel uses', async () => {
      const channel = {
        workspace_id: 'default',
        code: 'web',
        label: 'web',
        locale_codes: [],
        catalog_code: null,
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      };
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.locales.createChannel({
              ...channel,
              category_trees: [{ tree_code: 'missing', role: 'navigation' }]
            })
          )
        )
      ).toBe('foreign');
      await tree('shop');
      await db.locales.createChannel({
        ...channel,
        category_trees: [{ tree_code: 'shop', role: 'navigation' }]
      });
      expect(await codeOf(db.categories.deleteTree('default', 'shop'))).toBe('foreign');

      // Deleting the channel removes its links, which then no longer block the tree
      expect(await db.locales.deleteChannel('default', 'web')).toBe(true);
      expect(await db.categories.deleteTree('default', 'shop')).toBe(true);
    });

    it('updates a tree label', async () => {
      const created = await tree('google');
      await db.categories.updateTree({ ...created, label: 'Google taxonomy' });
      expect((await db.categories.getTree('default', 'google'))?.label).toBe('Google taxonomy');
    });

    it('nests categories and orders siblings', async () => {
      await tree('master', 'master');
      const home = await category('master', 'home', null, 2);
      const garden = await category('master', 'garden', null, 1);
      const tools = await category('master', 'tools', garden);
      const list = await db.categories.listCategories('default', 'master');
      expect(list.map(item => item.code)).toEqual(['tools', 'garden', 'home']);
      expect(list.find(item => item.id === tools)?.parent_id).toBe(garden);
      expect(list.find(item => item.id === home)?.parent_id).toBeNull();
    });

    it('keeps trees independent: same codes in different trees, no cross-tree parents', async () => {
      await tree('master', 'master');
      await tree('google');
      const master = await category('master', 'shoes');
      await category('google', 'shoes');
      expect(await codeOf(category('master', 'shoes'))).toBe('unique');
      expect(await codeOf(category('google', 'sneakers', master))).toBe('foreign');
      expect(await db.categories.listCategories('default', 'google')).toHaveLength(1);
    });

    it('moves a category within its tree only', async () => {
      await tree('master', 'master');
      await tree('google');
      const a = await category('master', 'a');
      const b = await category('master', 'b');
      const other = await category('google', 'c');
      await db.categories.moveCategory('default', b, a);
      expect((await db.categories.getCategory('default', b))?.parent_id).toBe(a);
      expect(await codeOf(db.categories.moveCategory('default', b, other))).toBe('foreign');
      await db.categories.moveCategory('default', b, null);
      expect((await db.categories.getCategory('default', b))?.parent_id).toBeNull();
    });

    it('updates label and sort order', async () => {
      await tree('master', 'master');
      const id = await category('master', 'a');
      const existing = await db.categories.getCategory('default', id);
      await db.categories.updateCategory({
        ...existing!,
        label: 'Renamed',
        sort_order: 5
      });
      const updated = await db.categories.getCategory('default', id);
      expect(updated?.label).toBe('Renamed');
      expect(updated?.sort_order).toBe(5);
    });

    it('places an entity in several categories across trees', async () => {
      await tree('master', 'master');
      await tree('google');
      const shoes = await category('master', 'shoes');
      const apparel = await category('google', 'apparel');
      const sale = await category('master', 'sale');
      const first = await entity();
      const second = await entity();
      await db.categories.addToCategory('default', first, shoes, now);
      await db.categories.addToCategory('default', first, apparel, now);
      await db.categories.addToCategory('default', first, sale, now);
      await db.categories.addToCategory('default', second, shoes, now);
      // placing twice is a no-op
      await db.categories.addToCategory('default', first, shoes, now);

      const placed = await db.categories.listForEntity('default', first);
      expect(placed.map(item => `${item.tree_code}:${item.code}`)).toEqual([
        'google:apparel',
        'master:sale',
        'master:shoes'
      ]);
      expect(await db.categories.listEntityIds('default', shoes)).toEqual([first, second].sort());
      const several = await db.categories.listForEntities('default', [first, second]);
      const codesOf = (id: string) =>
        several.filter(row => row.entity_id === id).map(row => row.category.code);
      expect(codesOf(first)).toEqual(['apparel', 'sale', 'shoes']);
      expect(codesOf(second)).toEqual(['shoes']);
      expect(several.find(row => row.category.id === sale)!.category).toEqual(
        await db.categories.getCategory('default', sale)
      );
      expect(await db.categories.listForEntities('default', [])).toEqual([]);
    });

    it('pages through the entities of a category, the latest placed first', async () => {
      await tree('master', 'master');
      const shoes = await category('master', 'shoes');
      const [first, second, third] = [await entity(), await entity(), await entity()];
      for (const [index, id] of [first, second, third].entries()) {
        await db.categories.addToCategory(
          'default',
          id,
          shoes,
          new Date(now.getTime() + index * 1000)
        );
      }
      const page = (limit: number, offset: number, in_catalogs?: string[]) =>
        db.categories.pageEntityIds('default', shoes, {
          limit,
          offset,
          ...(in_catalogs === undefined ? {} : { in_catalogs })
        });
      expect(await page(2, 0)).toEqual({ ids: [third, second], total: 3 });
      expect(await page(2, 2)).toEqual({ ids: [first], total: 3 });
      expect(await page(2, 4)).toEqual({ ids: [], total: 3 });

      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', first, 'sweden', now);
      expect(await page(2, 0, ['sweden'])).toEqual({ ids: [first], total: 1 });
      expect(await page(2, 0, [])).toEqual({ ids: [], total: 0 });
    });

    it('rejects an unknown entity or category', async () => {
      await tree('master', 'master');
      const id = await category('master', 'a');
      expect(await codeOf(db.categories.addToCategory('default', randomUUID(), id, now))).toBe(
        'foreign'
      );
      expect(
        await codeOf(db.categories.addToCategory('default', await entity(), randomUUID(), now))
      ).toBe('foreign');
    });

    it('removes an entity from a category', async () => {
      await tree('master', 'master');
      const id = await category('master', 'a');
      const placed = await entity();
      await db.categories.addToCategory('default', placed, id, now);
      expect(await db.categories.removeFromCategory('default', placed, id)).toBe(true);
      expect(await db.categories.removeFromCategory('default', placed, id)).toBe(false);
      expect(await db.categories.listForEntity('default', placed)).toEqual([]);
    });

    it('keeps the criteria of a smart category, whatever they ask, until it is manual', async () => {
      await tree('master', 'master');
      const id = await category('master', 'smart');
      const manual = (await db.categories.getCategory('default', id))!;
      const rule: CategoryDb['rule'] = {
        entity_type_id: entityTypeId,
        applies_to: 'variants',
        record_filter: {
          match: 'any',
          conditions: [
            { field: 'text', text: 'chair' },
            { field: 'status', op: 'none_of', values: ['active'] },
            { field: 'attribute', attribute_id: 'tags', op: 'equals', value: ['a', 'b'] },
            { field: 'attribute', attribute_id: 'width', op: 'equals', value: 0.25, locale: 'sv' },
            { field: 'attribute', attribute_id: 'color', op: 'is_empty', channel: 'web' },
            { field: 'completeness', channel: 'print', locale: '', min: 20, max: 99 },
            { field: 'signal', channel: 'web', kind: 'return_rate', locale: '', min: 0, max: 0.25 }
          ]
        }
      };
      const created: CategoryDb = { ...manual, id: randomUUID(), code: 'created', rule };
      await db.categories.createCategory(created);
      expect(await db.categories.getCategory('default', created.id)).toEqual(created);

      await db.categories.updateCategory({ ...manual, rule });
      expect(await db.categories.getCategory('default', id)).toEqual({ ...manual, rule });
      const listed = await db.categories.listCategories('default', 'master');
      expect(listed.map(one => one.rule)).toEqual([rule, rule]);
      const member = await entity();
      await db.categories.addToCategory('default', member, id, now);
      expect((await db.categories.listForEntity('default', member))[0]!.rule).toEqual(rule);

      await db.categories.updateCategory({ ...manual, rule: null });
      expect(await db.categories.getCategory('default', id)).toEqual(manual);
    });

    it('lists the smart categories of a workspace, and the workspaces that have any', async () => {
      expect(await db.categories.listSmartWorkspaceIds()).toEqual([]);
      await tree('b');
      await tree('a');
      const manual = await category('a', 'manual');
      const smart = async (treeCode: string, code: string) => {
        const id = await category(treeCode, code);
        await db.categories.updateCategory({
          ...(await db.categories.getCategory('default', id))!,
          rule: { entity_type_id: entityTypeId, record_filter: { match: 'all', conditions: [] } }
        });
        return id;
      };
      const [last, first] = [await smart('b', 'one'), await smart('a', 'two')];

      // Another workspace with only a manual category, and then a smart one
      await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
      await db.categories.createTree({
        ...(await db.categories.getTree('default', 'a'))!,
        workspace_id: 'other'
      });
      const elsewhere: CategoryDb = {
        ...(await db.categories.getCategory('default', manual))!,
        workspace_id: 'other',
        id: randomUUID()
      };
      await db.categories.createCategory(elsewhere);
      expect(await db.categories.listSmartCategories('other')).toEqual([]);
      expect(await db.categories.listSmartWorkspaceIds()).toEqual(['default']);
      const rule: CategoryDb['rule'] = {
        entity_type_id: entityTypeId,
        record_filter: { match: 'all', conditions: [] }
      };
      await db.categories.updateCategory({ ...elsewhere, rule });

      const ids = async (workspace: string) =>
        (await db.categories.listSmartCategories(workspace)).map(one => one.id);
      expect(await ids('default')).toEqual([first, last]);
      expect(await ids('other')).toEqual([elsewhere.id]);
      expect((await db.categories.listSmartWorkspaceIds()).toSorted()).toEqual([
        'default',
        'other'
      ]);
    });

    it('keeps one override per record and category, until either is deleted', async () => {
      await tree('master', 'master');
      const sale = await category('master', 'sale');
      const other = await category('master', 'other');
      const [first, second] = [await entity(), await entity()];
      const override = (category_id: string, entity_id: string, kind: 'pin' | 'exclude') =>
        db.categories.setOverride({
          workspace_id: 'default',
          category_id,
          entity_id,
          kind,
          created_at: now,
          created_by: 'someone'
        });
      await override(sale, first, 'pin');
      await override(sale, first, 'exclude');
      await override(sale, second, 'pin');
      await override(other, first, 'pin');

      expect(await db.categories.getOverride('default', sale, first)).toEqual({
        workspace_id: 'default',
        category_id: sale,
        entity_id: first,
        kind: 'exclude',
        created_at: now,
        created_by: 'someone'
      });
      expect(await db.categories.getOverride('default', other, second)).toBeNull();
      expect(await db.categories.listOverrides('default', sale)).toHaveLength(2);
      expect(await db.categories.listOverridesForEntity('default', first)).toHaveLength(2);
      expect(await codeOf(override(sale, randomUUID(), 'pin'))).toBe('foreign');

      expect(await db.categories.removeOverride('default', sale, second)).toBe(true);
      expect(await db.categories.removeOverride('default', sale, second)).toBe(false);
      expect(await db.categories.deleteCategory('default', other)).toBe(true);
      expect(await db.categories.listOverridesForEntity('default', first)).toHaveLength(1);
      expect(await db.entities.deleteEntity('default', first)).toBe(true);
      expect(await db.categories.listOverrides('default', sale)).toEqual([]);
    });

    it('pages through members and exclusions, within the catalogs asked for', async () => {
      await tree('master', 'master');
      const sale = await category('master', 'sale');
      const [old, recent, out] = [await entity(), await entity(), await entity()];
      await db.categories.addToCategory('default', old, sale, new Date(1000));
      await db.categories.addToCategory('default', recent, sale, new Date(2000));
      for (const [entity_id, kind] of [
        [recent, 'pin'],
        [out, 'exclude']
      ] as const) {
        await db.categories.setOverride({
          workspace_id: 'default',
          category_id: sale,
          entity_id,
          kind,
          created_at: now,
          created_by: null
        });
      }
      const page = (state: 'included' | 'excluded', offset = 0, in_catalogs?: string[]) =>
        db.categories.listMembers('default', sale, { state, limit: 1, offset, in_catalogs });

      expect(await page('included')).toEqual({
        total: 2,
        items: [
          {
            entity_id: recent,
            override: 'pin',
            overridden_at: now,
            overridden_by: null
          }
        ]
      });
      expect(await page('included', 1)).toMatchObject({
        total: 2,
        items: [{ entity_id: old, override: null, overridden_at: null }]
      });
      expect(await page('excluded')).toMatchObject({ total: 1, items: [{ entity_id: out }] });

      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'Sweden',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', old, 'sweden', now);
      expect(await page('included', 0, ['sweden'])).toMatchObject({
        total: 1,
        items: [{ entity_id: old }]
      });
      expect(await page('excluded', 0, ['sweden'])).toEqual({ total: 0, items: [] });
    });

    it('refuses to delete what is still referenced', async () => {
      await tree('google');
      const parent = await category('google', 'parent');
      const child = await category('google', 'child', parent);
      const placed = await entity();
      await db.categories.addToCategory('default', placed, child, now);

      expect(await codeOf(db.categories.deleteTree('default', 'google'))).toBe('foreign');
      expect(await codeOf(db.categories.deleteCategory('default', parent))).toBe('foreign');
      expect(await codeOf(db.categories.deleteCategory('default', child))).toBe('foreign');

      await db.categories.removeFromCategory('default', placed, child);
      expect(await db.categories.deleteCategory('default', child)).toBe(true);
      expect(await db.categories.deleteCategory('default', parent)).toBe(true);
      expect(await db.categories.deleteCategory('default', parent)).toBe(false);
      expect(await db.categories.deleteTree('default', 'google')).toBe(true);
      expect(await db.categories.deleteTree('default', 'google')).toBe(false);
    });

    it('holds an imported taxonomy, its mappings and what a new version changed', async () => {
      await db.categories.createTree({
        workspace_id: 'default',
        code: 'google',
        label: 'Google',
        kind: 'channel',
        catalog_code: null,
        source: 'google',
        source_version: '1',
        source_hash: 'a',
        retire_old_ids_on: null,
        created_at: now
      });
      await tree('master', 'master');
      const own = await category('master', 'jackets');
      const imported = (
        externalId: string,
        label: string,
        parentId: string | null
      ): CategoryDb => ({
        workspace_id: 'default',
        id: randomUUID(),
        tree_code: 'google',
        parent_id: parentId,
        code: `c${externalId}`,
        label,
        sort_order: 0,
        external_id: externalId,
        retired_at: null,
        rule: null,
        created_at: now
      });
      const root = imported('1', 'Apparel', null);
      const leaf = imported('2', 'Rain 100% Jackets', root.id);
      await db.categories.saveImportedCategories([root, leaf]);
      await db.categories.saveImportedCategories([
        root,
        { ...leaf, label: 'Rain Coats 100%', retired_at: now }
      ]);
      expect(await db.categories.getCategory('default', leaf.id)).toMatchObject({
        label: 'Rain Coats 100%',
        retired_at: now
      });
      expect(await db.categories.listChildren('default', 'google', null)).toMatchObject([
        { id: root.id, has_children: true }
      ]);
      expect(await db.categories.listChildren('default', 'google', root.id)).toMatchObject([
        { id: leaf.id, has_children: false }
      ]);
      // Letters outside ASCII are found whatever their case
      const apples = await category('master', 'apples', null, 0, 'Äpplen');
      for (const query of ['äpplen', 'ÄPPLEN', 'Äpp']) {
        expect(
          (await db.categories.searchCategories('default', 'master', query, 10)).map(c => c.id)
        ).toEqual([apples]);
      }
      // A retired category is not found, and wildcards are text
      expect(await db.categories.searchCategories('default', 'google', '100%', 10)).toEqual([]);
      await db.categories.saveImportedCategories([leaf]);
      expect(
        (await db.categories.searchCategories('default', 'google', '100%', 10)).map(c => c.id)
      ).toEqual([leaf.id]);
      expect(
        (await db.categories.searchCategories('default', 'google', '1', 10)).map(c => c.id)
      ).toEqual([root.id, leaf.id]);
      expect(await db.categories.searchCategories('default', 'google', '1', 1)).toHaveLength(1);

      const mapping = {
        workspace_id: 'default',
        category_id: own,
        target_tree_code: 'google',
        target_category_id: root.id,
        updated_at: now,
        updated_by: null
      };
      await db.categories.setMapping(mapping);
      await db.categories.setMapping({ ...mapping, target_category_id: leaf.id });
      expect(await db.categories.listMappings('default')).toEqual([
        { ...mapping, target_category_id: leaf.id }
      ]);

      const update = {
        workspace_id: 'default',
        id: randomUUID(),
        tree_code: 'google',
        from_version: '1',
        to_version: '2',
        changes: [{ id: 'added-3', kind: 'added' as const, before: [], after: [] }],
        change_list: null,
        kept: [],
        created_at: now
      };
      await db.categories.createUpdate(update);

      const other = await category('master', 'other', null, 1);
      const place = (target: string) => ({
        ...mapping,
        target_tree_code: 'master',
        target_category_id: target
      });
      const replace = (targets: string[]) =>
        db.core.transaction(tx =>
          tx.categories.replaceNavigationMappings('default', own, 'master', targets.map(place))
        );
      const placed = async () =>
        (await db.categories.listNavigationMappings('default')).map(m => m.target_category_id);
      await replace([apples, other]);
      expect((await placed()).toSorted()).toEqual([apples, other].toSorted());
      await replace([other]);
      expect(await db.categories.listNavigationMappings('default')).toEqual([place(other)]);
      // Deleting a category takes the places in it along
      await db.categories.deleteCategory('default', other);
      expect(await placed()).toEqual([]);
      await db.categories.setUpdateKept('default', update.id, ['added-3']);
      expect(await db.categories.listUpdates('default', 'google')).toEqual([
        { ...update, kept: ['added-3'] }
      ]);
      const changeList = {
        file_name: 'changes.csv',
        uploaded_at: now.toISOString(),
        changes: [{ ...update.changes[0]!, exact: true as const }],
        problems: [{ row: 2, old_id: '9', new_id: '3', reason: 'unknown_old_id' as const }]
      };
      await db.categories.setUpdateChangeList('default', update.id, changeList);
      expect(await db.categories.getUpdate('default', update.id)).toEqual({
        ...update,
        change_list: changeList,
        kept: ['added-3']
      });
      await db.categories.setUpdateChangeList('default', update.id, null);
      expect((await db.categories.getUpdate('default', update.id))!.change_list).toBeNull();

      const id = await entity();
      await db.categories.addToCategory('default', id, leaf.id, now);
      expect(await db.categories.listPlacements('default', 'google')).toEqual([
        { entity_id: id, category_id: leaf.id }
      ]);
      expect(await codeOf(db.categories.deleteTreeCategories('default', 'google'))).toBe('foreign');
      await db.categories.removeFromCategory('default', id, leaf.id);
      await db.categories.deleteTreeCategories('default', 'google');
      await db.categories.deleteTree('default', 'google');
      expect(await db.categories.listMappings('default')).toEqual([]);
      expect(await db.categories.getUpdate('default', update.id)).toBeNull();
    });
  });
}

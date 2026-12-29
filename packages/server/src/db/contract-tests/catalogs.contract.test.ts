import { flatSearch } from './flatSearch';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

const catalog = (code: string) => ({
  workspace_id: 'default',
  code,
  label: code,
  criteria: null,
  country: null,
  size_system: null,
  locale_codes: [] as string[],
  currency_codes: [] as string[],
  created_at: now
});

const channel = (code: string, catalog_code: string | null) => ({
  workspace_id: 'default',
  code,
  label: code,
  catalog_code,
  category_trees: [],
  locale_codes: [],
  syndication_level: null,
  currency_codes: [],
  attribute_mappings: [],
  templates: [],
  created_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`catalogs (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('stores, updates and lists catalogs', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      await db.catalogs.createCatalog(catalog('norway'));

      expect(await db.catalogs.getCatalog('default', 'sweden')).toEqual(catalog('sweden'));
      expect(await db.catalogs.getCatalog('default', 'finland')).toBeNull();
      expect((await db.catalogs.listCatalogs('default')).map(c => c.code)).toEqual([
        'norway',
        'sweden'
      ]);

      expect(
        await db.catalogs.updateCatalog('default', 'sweden', {
          ...catalog('sweden'),
          label: 'Sverige'
        })
      ).toBe(true);
      expect((await db.catalogs.getCatalog('default', 'sweden'))?.label).toBe('Sverige');
      expect(await db.catalogs.updateCatalog('default', 'finland', catalog('finland'))).toBe(false);
    });

    it('rejects a duplicate code', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      expect(await codeOf(db.catalogs.createCatalog(catalog('sweden')))).toBe('unique');
    });

    it('is in use while a channel belongs to it', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      await db.locales.createChannel(channel('web', 'sweden'));
      await db.locales.createChannel(channel('print', null));

      expect((await db.locales.getChannel('default', 'web'))?.catalog_code).toBe('sweden');
      expect((await db.locales.getChannel('default', 'print'))?.catalog_code).toBeNull();
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);
      expect(await codeOf(db.catalogs.deleteCatalog('default', 'sweden'))).toBe('foreign');

      await db.locales.updateChannel('default', 'web', {
        label: 'web',
        catalog_code: null,
        category_trees: [],
        locale_codes: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: []
      });
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
      expect(await db.catalogs.deleteCatalog('default', 'sweden')).toBe(true);
      expect(await db.catalogs.deleteCatalog('default', 'sweden')).toBe(false);
    });

    it('requires an assigned catalog to exist in the channel workspace', async () => {
      await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
      await db.catalogs.createCatalog({ ...catalog('sweden'), workspace_id: 'other' });
      expect(await codeOf(db.locales.createChannel(channel('web', 'sweden')))).toBe('foreign');
      expect(await db.locales.getChannel('default', 'web')).toBeNull();

      await db.locales.createChannel(channel('web', null));
      expect(
        await codeOf(db.locales.updateChannel('default', 'web', channel('web', 'missing')))
      ).toBe('foreign');
      expect((await db.locales.getChannel('default', 'web'))?.catalog_code).toBeNull();
    });

    describe('assortment', () => {
      const makeEntity = async () => {
        const typeId = randomUUID();
        const familyId = randomUUID();
        await db.entities.createEntityType({
          id: typeId,
          workspace_id: 'default',
          code: `product_${typeId.slice(0, 8).replaceAll('-', '')}`,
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
        const id = randomUUID();
        await db.entities.createEntity({
          id,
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
        return id;
      };

      it('adds and removes entities, and adding twice changes nothing', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        await db.catalogs.createCatalog(catalog('norway'));
        const first = await makeEntity();
        const second = await makeEntity();

        expect(await db.catalogs.addToCatalog('default', first, 'sweden', now)).toBe(true);
        expect(await db.catalogs.addToCatalog('default', first, 'sweden', now)).toBe(false);
        await db.catalogs.addToCatalog('default', first, 'norway', now);
        await db.catalogs.addToCatalog('default', second, 'sweden', now);

        expect((await db.catalogs.listForEntity('default', first)).map(c => c.code)).toEqual([
          'norway',
          'sweden'
        ]);
        expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual(
          [first, second].sort()
        );

        expect(await db.catalogs.countRecords('default', [])).toBe(2);
        expect(await db.catalogs.countRecords('default', [['sweden']])).toBe(2);
        expect(await db.catalogs.countRecords('default', [['norway', 'sweden']])).toBe(2);
        expect(await db.catalogs.countRecords('default', [['sweden'], ['norway']])).toBe(1);
        expect(await db.catalogs.countRecords('default', [[]])).toBe(0);

        const byEntity = Map.groupBy(
          await db.catalogs.listForEntities('default', [first, second, randomUUID()]),
          row => row.entity_id
        );
        expect(byEntity.get(first)?.map(row => row.catalog_code)).toEqual(['norway', 'sweden']);
        expect(byEntity.get(second)?.map(row => row.catalog_code)).toEqual(['sweden']);
        expect(byEntity.size).toBe(2);

        expect(await db.catalogs.removeFromCatalog('default', first, 'norway')).toBe(true);
        expect(await db.catalogs.removeFromCatalog('default', first, 'norway')).toBe(false);
        expect(await db.catalogs.listEntityIds('default', 'norway')).toEqual([]);
      });

      it('keeps conditions, and what they place apart from what is set by hand', async () => {
        const criteria = [
          {
            entity_type_id: 'product',
            record_filter: { match: 'all' as const, conditions: [] }
          }
        ];
        await db.catalogs.createCatalog({ ...catalog('sweden'), criteria });
        await db.catalogs.createCatalog(catalog('norway'));
        expect(await db.catalogs.listRuleCatalogs('default')).toEqual([
          { ...catalog('sweden'), criteria }
        ]);
        expect(await db.catalogs.listRuleWorkspaceIds()).toEqual(['default']);

        const [a, b] = [await makeEntity(), await makeEntity()].toSorted() as [string, string];
        const place = (id: string) => db.catalogs.placeByRule('default', id, 'sweden', now);
        const settings = async () =>
          (await db.catalogs.listSettings('default', 'sweden')).map(row => [
            row.entity_id,
            row.included,
            row.by_rule
          ]);
        expect([await place(a), await place(a), await place(b)]).toEqual([true, false, true]);
        expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
        expect(await db.catalogs.addToCatalog('default', a, 'sweden', now)).toBe(true);
        expect(await db.catalogs.setOverride('default', b, 'sweden', false)).toBe(true);
        expect(await db.catalogs.removeByRule('default', a, 'sweden')).toBe(false);
        expect(await place(b)).toBe(false);
        expect(await settings()).toEqual([
          [a, true, false],
          [b, false, false]
        ]);
        expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);

        await db.catalogs.markByRule('default', 'sweden', [a, b], true);
        expect(await settings()).toEqual([
          [a, true, true],
          [b, false, false]
        ]);
        expect(await db.catalogs.deleteCatalog('default', 'sweden')).toBe(true);
      });

      it('inherits the closest override and rolls memberships up from sellable leaves', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        const root = await makeEntity();
        const original = (await db.entities.getEntity('default', root))!;
        const child = async (parent_id: string) => {
          const id = randomUUID();
          await db.entities.createEntity({ ...original, id, parent_id });
          return id;
        };
        const colour = await child(root);
        const first = await child(colour);
        const second = await child(colour);
        const sibling = await child(root);
        const everyone = [root, colour, first, second, sibling];
        // Every way of asking gives the same records
        const members = async () => {
          const ids = (await db.catalogs.listEntityIds('default', 'sweden')).sort();
          const effective = await db.catalogs.listEffectiveForEntities('default', everyone);
          expect(effective.map(row => row.entity_id).sort()).toEqual(ids);
          const listed = await db.entities.listEntities('default', { catalog: 'sweden' });
          expect(listed.map(entity => entity.id).sort()).toEqual(ids);
          const within = await db.entities.listEntities('default', { in_catalogs: ['sweden'] });
          expect(within.map(entity => entity.id).sort()).toEqual(ids);
          return ids;
        };
        await db.catalogs.addToCatalog('default', root, 'sweden', now);
        expect(await members()).toEqual([root, colour, first, second, sibling].sort());
        await db.catalogs.setOverride('default', colour, 'sweden', false);
        expect(await members()).toEqual([root, sibling].sort());
        await db.catalogs.setOverride('default', first, 'sweden', true);
        expect(await members()).toEqual([root, colour, first, sibling].sort());
        await db.catalogs.removeFromCatalog('default', root, 'sweden');
        expect(await members()).toEqual([root, colour, first].sort());
        const moved = (await db.entities.getEntity('default', first))!;
        await db.entities.updateEntity({ ...moved, parent_id: sibling });
        expect(await members()).toEqual([root, sibling, first].sort());
        await db.catalogs.setOverride('default', first, 'sweden', null);
        expect(await members()).toEqual([]);
      });

      it('rejects an unknown catalog or entity', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        const id = await makeEntity();
        expect(await codeOf(db.catalogs.addToCatalog('default', id, 'finland', now))).toBe(
          'foreign'
        );
        expect(await codeOf(db.catalogs.addToCatalog('default', randomUUID(), 'sweden', now))).toBe(
          'foreign'
        );
      });

      it('counts records by type and lists the values set for a catalog', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        await db.catalogs.createCatalog(catalog('norway'));
        const root = await makeEntity();
        const outside = await makeEntity();
        const entity = (await db.entities.getEntity('default', root))!;
        const below = async (status: 'active' | 'archived') => {
          const id = randomUUID();
          await db.entities.createEntity({ ...entity, id, parent_id: root, status });
          return id;
        };
        const variant = await below('active');
        const archived = await below('archived');
        await db.catalogs.addToCatalog('default', root, 'sweden', now);
        await db.catalogs.addToCatalog('default', variant, 'norway', now);

        const type = entity.entity_type_id;
        expect(await db.catalogs.countByType('default', [])).toHaveLength(2);
        expect(await db.catalogs.countByType('default', [['sweden']])).toEqual([
          { entity_type_id: type, products: 1, variants: 1 }
        ]);
        expect(await db.catalogs.countByType('default', [['sweden'], []])).toEqual([]);
        await db.catalogs.setOverride('default', root, 'sweden', null);
        await db.catalogs.addToCatalog('default', archived, 'sweden', now);
        // What a variant is in, its product is in too
        expect(await db.catalogs.countByType('default', [['sweden'], ['norway']])).toEqual([
          { entity_type_id: type, products: 1, variants: 0 }
        ]);

        const attribute = randomUUID();
        await db.attributes.createAttribute({
          id: attribute,
          workspace_id: 'default',
          code: 'title',
          label: 'Title',
          description: '',
          type: 'text',
          config: {},
          localizable: true,
          scopable: true,
          scope_kind: 'global',
          scope_id: null,
          archived: false,
          sort_order: 0,
          created_at: now,
          updated_at: now,
          key_attribute: false,
          overridable: true,
          sources: null
        });
        const value = (
          entity_id: string,
          source: string,
          extra: { catalog?: string; state?: 'active' | 'proposed'; locale?: string } = {}
        ) =>
          db.values.upsertCandidate({
            workspace_id: 'default',
            entity_id,
            attribute_id: attribute,
            locale: 'en',
            catalog: 'sweden',
            channel: '',
            source,
            state: 'active',
            value: 'x',
            number: null,
            actor: null,
            token: null,
            job: null,
            raw_ref: null,
            source_locale: null,
            source_sequence: null,
            updated_at: now,
            reviewed_by: null,
            reviewed_at: null,
            reviewed_over: null,
            ...extra
          });
        // Twice from different sources is one value
        await value(root, 'ui');
        await value(root, 'import:erp');
        await value(root, 'ui', { locale: 'sv', state: 'proposed' });
        await value(root, 'ui', { catalog: 'norway' });
        await value(archived, 'ui');
        await value(outside, 'ui');
        expect(await db.catalogs.listCatalogValues('default', 'sweden')).toEqual([
          { entity_id: root, attribute_id: attribute, locale: 'en', by_rule: false }
        ]);
        await value(root, 'rule:returns', { locale: 'sv' });
        expect(await db.catalogs.listCatalogValues('default', 'sweden')).toContainEqual({
          entity_id: root,
          attribute_id: attribute,
          locale: 'sv',
          by_rule: true
        });
      });

      it('is in use while an entity is in the catalog', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        const id = await makeEntity();
        await db.catalogs.addToCatalog('default', id, 'sweden', now);
        expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);
        await db.catalogs.removeFromCatalog('default', id, 'sweden');
        expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
      });

      it('filters entities by catalog and removes the links with the entity', async () => {
        await db.catalogs.createCatalog(catalog('sweden'));
        const inCatalog = await makeEntity();
        const outside = await makeEntity();
        await db.catalogs.addToCatalog('default', inCatalog, 'sweden', now);

        const all = await db.entities.listEntities('default', {});
        expect(all.map(e => e.id).sort()).toEqual([inCatalog, outside].sort());
        const listed = await db.entities.listEntities('default', {
          catalog: 'sweden'
        });
        expect(listed.map(e => e.id)).toEqual([inCatalog]);

        const entity = (await db.entities.getEntity('default', inCatalog))!;
        const searched = await db.entities.searchEntities(
          'default',
          flatSearch({
            entity_type_id: entity.entity_type_id,
            catalog: 'sweden',
            limit: 10,
            offset: 0
          })
        );
        expect(searched.total).toBe(1);
        expect(searched.items.map(item => item.entity.id)).toEqual([inCatalog]);
        const none = await db.entities.searchEntities(
          'default',
          flatSearch({
            entity_type_id: entity.entity_type_id,
            catalog: 'norway',
            limit: 10,
            offset: 0
          })
        );
        expect(none.total).toBe(0);

        expect(await db.entities.deleteEntity('default', inCatalog)).toBe(true);
        expect(await db.catalogs.listEntityIds('default', 'sweden')).toEqual([]);
        expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
      });
    });
  });
}

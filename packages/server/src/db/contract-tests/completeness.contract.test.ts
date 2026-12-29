import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`completeness (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let familyId: string;
    let first: string;
    let second: string;

    const entity = async (status: EntityDb['status'], family = familyId) => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: family,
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
      ({ db, dispose } = await create());
      typeId = randomUUID();
      familyId = randomUUID();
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
      first = await entity('active');
      second = await entity('draft');
    });

    afterEach(() => dispose());

    it('replaces the rows of one entity and leaves others alone', async () => {
      await db.completeness.replaceForEntity('default', first, [
        {
          channel: 'web',
          locale: 'en',
          required: 2,
          filled: 1,
          missing: ['a']
        },
        { channel: 'web', locale: 'sv', required: 2, filled: 2, missing: [] }
      ]);
      await db.completeness.replaceForEntity('default', second, [
        {
          channel: 'web',
          locale: 'en',
          required: 1,
          filled: 0,
          missing: ['b']
        }
      ]);
      await db.completeness.replaceForEntity('default', first, [
        { channel: 'web', locale: 'en', required: 2, filled: 2, missing: [] }
      ]);

      expect(await db.completeness.listForEntity('default', first)).toEqual([
        { channel: 'web', locale: 'en', required: 2, filled: 2, missing: [] }
      ]);
      expect(await db.completeness.listForEntity('default', second)).toHaveLength(1);
    });

    it('totals per channel and locale, leaving out archived entities and applying filters', async () => {
      const archived = await entity('archived');
      await db.completeness.replaceForEntity('default', first, [
        { channel: 'web', locale: 'en', required: 2, filled: 2, missing: [] }
      ]);
      await db.completeness.replaceForEntity('default', second, [
        {
          channel: 'web',
          locale: 'en',
          required: 2,
          filled: 1,
          missing: ['a']
        }
      ]);
      await db.completeness.replaceForEntity('default', archived, [
        {
          channel: 'web',
          locale: 'en',
          required: 2,
          filled: 0,
          missing: ['a', 'b']
        }
      ]);

      expect(await db.completeness.overview('default', {})).toEqual([
        {
          channel: 'web',
          locale: 'en',
          entities: 2,
          complete: 1,
          required: 4,
          filled: 3
        }
      ]);
      expect(await db.completeness.overview('default', { family_id: randomUUID() })).toEqual([]);
      expect(await db.completeness.overview('default', { entity_type_id: typeId })).toHaveLength(1);
      expect(await db.completeness.overview('default', { in_catalogs: ['none'] })).toEqual([]);
    });

    it('counts the records of the catalogs and everything below them', async () => {
      const child = async (parentId: string) => {
        const id = randomUUID();
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: parentId,
          variant_definition_id: null,
          axis_key: null,
          status: 'active',
          created_at: now,
          updated_at: now
        });
        return id;
      };
      const variant = await child(first);
      const grandchild = await child(variant);
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', first, 'shop', now);
      for (const id of [first, second, variant, grandchild]) {
        await db.completeness.replaceForEntity('default', id, [
          { channel: 'web', locale: 'en', required: 1, filled: 1, missing: [] }
        ]);
      }

      expect(await db.completeness.overview('default', { in_catalogs: ['shop'] })).toMatchObject([
        { entities: 3, required: 3 }
      ]);
    });

    it('counts the valid and rejected records of each channel, in its catalog and the filter', async () => {
      const channel = async (code: string, catalog: string | null) =>
        db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          catalog_code: catalog,
          locale_codes: [],
          category_trees: [],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      for (const code of ['shop', 'outlet']) {
        await db.catalogs.createCatalog({
          workspace_id: 'default',
          code,
          label: code,
          created_at: now
        });
      }
      await channel('web', null);
      await channel('store', 'shop');
      const third = await entity('active');
      const archived = await entity('archived');
      await db.catalogs.addToCatalog('default', first, 'shop', now);
      await db.catalogs.addToCatalog('default', second, 'outlet', now);
      const rows = (filled: number) =>
        ['web', 'store'].flatMap(code => [
          { channel: code, locale: 'en', required: 1, filled: 1, missing: [] },
          { channel: code, locale: 'sv', required: 1, filled, missing: filled ? [] : ['a'] }
        ]);
      // first: complete but rejected by web; second: complete; third: incomplete in sv
      await db.completeness.replaceForEntity('default', first, rows(1));
      await db.completeness.replaceForEntity('default', second, rows(1));
      await db.completeness.replaceForEntity('default', third, rows(0));
      await db.completeness.replaceForEntity('default', archived, rows(1));
      await db.rejections.createRejections(
        [first, first, archived].map(entityId => ({
          id: randomUUID(),
          workspace_id: 'default',
          channel_code: 'web',
          entity_id: entityId,
          locale: '',
          field: null,
          code: null,
          reason: 'Refused',
          created_at: now
        }))
      );
      const channels = [
        { code: 'web', catalog_code: null },
        { code: 'store', catalog_code: 'shop' }
      ];

      expect(await db.completeness.channelValidity('default', channels, {})).toEqual([
        { channel: 'web', records: 3, valid: 1, rejected: 1 },
        { channel: 'store', records: 1, valid: 1, rejected: 0 }
      ]);
      expect(
        await db.completeness.channelValidity('default', channels, { in_catalogs: ['outlet'] })
      ).toEqual([
        { channel: 'web', records: 1, valid: 1, rejected: 0 },
        { channel: 'store', records: 0, valid: 0, rejected: 0 }
      ]);
    });

    it('tells how complete the records of a catalog are for its channels, by type', async () => {
      const variant = randomUUID();
      const parent = (await db.entities.getEntity('default', first))!;
      await db.entities.createEntity({ ...parent, id: variant, parent_id: first });
      const archived = await entity('archived');
      for (const code of ['shop', 'outlet']) {
        await db.catalogs.createCatalog({
          workspace_id: 'default',
          code,
          label: code,
          created_at: now
        });
      }
      for (const id of [first, second, archived]) {
        await db.catalogs.addToCatalog('default', id, 'shop', now);
      }
      await db.catalogs.addToCatalog('default', second, 'outlet', now);
      for (const [id, filled] of [
        [first, 1],
        [second, 0],
        [variant, 0],
        [archived, 0]
      ] as const) {
        await db.completeness.replaceForEntity(
          'default',
          id,
          ['web', 'other'].map(channel => ({
            channel,
            locale: 'en',
            required: 1,
            filled,
            missing: []
          }))
        );
      }
      const about = { channel: 'web', locale: 'en', entity_type_id: typeId };
      const readiness = (channels: string[], within: string[][]) =>
        db.completeness.catalogReadiness('default', channels, within);
      expect(await readiness(['web'], [['shop']])).toEqual([
        { ...about, records: 3, complete: 1, incomplete_products: 1 }
      ]);
      expect(await readiness(['web'], [['shop'], ['outlet']])).toEqual([
        { ...about, records: 1, complete: 0, incomplete_products: 1 }
      ]);
      expect(await readiness([], [['shop']])).toEqual([]);
    });

    it('splits the totals by family', async () => {
      const otherFamily = randomUUID();
      await db.entities.createFamily({
        id: otherFamily,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'other',
        label: 'Other',
        is_default: false,
        sort_order: 1,
        created_at: now,
        updated_at: now
      });
      const other = await entity('active', otherFamily);
      await db.completeness.replaceForEntity('default', first, [
        { channel: 'web', locale: 'en', required: 2, filled: 2, missing: [] }
      ]);
      await db.completeness.replaceForEntity('default', second, [
        {
          channel: 'web',
          locale: 'en',
          required: 2,
          filled: 1,
          missing: ['a']
        }
      ]);
      await db.completeness.replaceForEntity('default', other, [
        {
          channel: 'web',
          locale: 'en',
          required: 1,
          filled: 0,
          missing: ['a']
        }
      ]);

      const rows = await db.completeness.overviewByFamily('default', {
        entity_type_id: typeId
      });
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            entity_type_id: typeId,
            family_id: familyId,
            channel: 'web',
            locale: 'en',
            entities: 2,
            complete: 1,
            required: 4,
            filled: 3
          },
          {
            entity_type_id: typeId,
            family_id: otherFamily,
            channel: 'web',
            locale: 'en',
            entities: 1,
            complete: 0,
            required: 1,
            filled: 0
          }
        ])
      );
      expect(
        await db.completeness.overviewByFamily('default', {
          entity_type_id: randomUUID()
        })
      ).toEqual([]);
    });

    it('removes the rows when the entity is deleted', async () => {
      await db.completeness.replaceForEntity('default', second, [
        {
          channel: 'web',
          locale: 'en',
          required: 1,
          filled: 0,
          missing: ['a']
        }
      ]);
      await db.entities.deleteEntity('default', second);
      expect(await db.completeness.listForEntity('default', second)).toEqual([]);
    });
  });
}

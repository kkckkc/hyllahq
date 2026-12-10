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

    const entity = async (status: EntityDb['status']) => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: familyId,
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
        { channel: 'web', locale: 'en', required: 2, filled: 1, missing: ['a'] },
        { channel: 'web', locale: 'sv', required: 2, filled: 2, missing: [] }
      ]);
      await db.completeness.replaceForEntity('default', second, [
        { channel: 'web', locale: 'en', required: 1, filled: 0, missing: ['b'] }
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
        { channel: 'web', locale: 'en', required: 2, filled: 1, missing: ['a'] }
      ]);
      await db.completeness.replaceForEntity('default', archived, [
        { channel: 'web', locale: 'en', required: 2, filled: 0, missing: ['a', 'b'] }
      ]);

      expect(await db.completeness.overview('default', {})).toEqual([
        { channel: 'web', locale: 'en', entities: 2, complete: 1, required: 4, filled: 3 }
      ]);
      expect(await db.completeness.overview('default', { family_id: randomUUID() })).toEqual([]);
      expect(await db.completeness.overview('default', { entity_type_id: typeId })).toHaveLength(1);
      expect(await db.completeness.overview('default', { in_catalogs: ['none'] })).toEqual([]);
    });

    it('removes the rows when the entity is deleted', async () => {
      await db.completeness.replaceForEntity('default', second, [
        { channel: 'web', locale: 'en', required: 1, filled: 0, missing: ['a'] }
      ]);
      await db.entities.deleteEntity('default', second);
      expect(await db.completeness.listForEntity('default', second)).toEqual([]);
    });
  });
}

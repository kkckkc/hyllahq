import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MergeDb } from '../../domain/merges/db/mergesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const merge = (merged_id: string, into_id: string, sequence: number): MergeDb => ({
  workspace_id: 'default',
  merged_id,
  into_id,
  label: `Record ${merged_id}`,
  sequence,
  merged_by: null,
  merged_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`merges (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const entityTypeId = randomUUID();
      const familyId = randomUUID();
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
      for (const id of ['b', 'c']) {
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: entityTypeId,
          family_id: familyId,
          parent_id: null,
          variant_definition_id: null,
          axis_key: null,
          status: 'draft',
          created_at: now,
          updated_at: now
        });
      }
    });

    afterEach(() => dispose());

    it('keeps every lookup one step from the survivor', async () => {
      await db.merges.recordMerge(merge('a', 'b', 1));
      expect(await db.merges.getMerge('default', 'a')).toEqual({
        ...merge('a', 'b', 1),
        merged_by_name: null
      });

      await db.merges.recordMerge(merge('b', 'c', 2));
      expect(await db.merges.listMergedInto('default', 'c')).toEqual([
        merge('a', 'c', 1),
        merge('b', 'c', 2)
      ]);
      expect(await db.merges.listMergedInto('default', 'b')).toEqual([]);
      expect(await db.merges.getMerge('default', 'c')).toBeNull();
    });

    it('forgets the merges when the survivor is deleted', async () => {
      await db.merges.recordMerge(merge('a', 'b', 1));
      await db.entities.deleteEntity('default', 'b');
      expect(await db.merges.getMerge('default', 'a')).toBeNull();
    });
  });
}

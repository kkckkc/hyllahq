import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConflictDb } from '../../domain/conflicts/db/conflictsDatabase';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-02T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`value conflicts (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const entity = async () => {
      const entityTypeId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        code: `type_${entityTypeId.slice(0, 8)}`,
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
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      };
      await db.entities.createEntity(created);
      return created.id;
    };

    const newConflict = (entityId: string, overrides: Partial<ConflictDb> = {}): ConflictDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: entityId,
      attribute_id: 'a1',
      locale: 'en',
      catalog: '',
      channel: '',
      source: 'import:erp',
      manual_value: 'By hand',
      upstream_value: { text: 'From ERP', n: 1 },
      job: 'run-1',
      status: 'open',
      resolved_by: null,
      resolved_at: null,
      created_at: now,
      updated_at: now,
      ...overrides
    });

    it('opens a conflict and updates the open one for the same address and source', async () => {
      const id = await entity();
      const first = await db.conflicts.upsertOpen(newConflict(id));
      expect(first.status).toBe('open');

      const second = await db.conflicts.upsertOpen(
        newConflict(id, {
          upstream_value: 'Newer',
          job: 'run-2',
          updated_at: later
        })
      );
      expect(second.id).toBe(first.id);
      expect(second.created_at).toEqual(now);

      const stored = await db.conflicts.getConflict('default', first.id);
      expect(stored).toMatchObject({
        id: first.id,
        manual_value: 'By hand',
        upstream_value: 'Newer',
        job: 'run-2',
        status: 'open',
        resolved_by: null,
        resolved_at: null,
        created_at: now,
        updated_at: later
      });
    });

    it('keeps one open conflict per source at an address', async () => {
      const id = await entity();
      await db.conflicts.upsertOpen(newConflict(id));
      await db.conflicts.upsertOpen(newConflict(id, { source: 'import:plm' }));
      await db.conflicts.upsertOpen(newConflict(id, { locale: 'sv' }));

      const open = await db.conflicts.listOpenAt({
        workspace_id: 'default',
        entity_id: id,
        attribute_id: 'a1',
        locale: 'en',
        catalog: '',
        channel: ''
      });
      expect(open.map(conflict => conflict.source)).toEqual(['import:erp', 'import:plm']);
      expect(open[0]!.upstream_value).toEqual({ text: 'From ERP', n: 1 });
      expect(await db.conflicts.listOpenForEntities('default', [id])).toHaveLength(3);
      expect(await db.conflicts.listOpenForEntities('default', [])).toEqual([]);
    });

    it('does not close a conflict updated since it was read', async () => {
      const id = await entity();
      const read = await db.conflicts.upsertOpen(newConflict(id));
      await db.conflicts.upsertOpen(
        newConflict(id, { upstream_value: 'Newer', updated_at: later })
      );

      const close = (expected: Date) =>
        db.conflicts.closeConflict('default', read.id, 'accepted', 'u1', later, expected);
      expect(await close(read.updated_at)).toBe(false);
      expect(await db.conflicts.getConflict('default', read.id)).toMatchObject({ status: 'open' });
      expect(await close(later)).toBe(true);
    });

    it('closes a conflict once and opens a new one after it', async () => {
      const id = await entity();
      const conflict = await db.conflicts.upsertOpen(newConflict(id));
      expect(
        await db.conflicts.closeConflict('default', conflict.id, 'rejected', 'u1', later)
      ).toBe(true);
      expect(
        await db.conflicts.closeConflict('default', conflict.id, 'accepted', 'u1', later)
      ).toBe(false);
      expect(await db.conflicts.getConflict('default', conflict.id)).toMatchObject({
        status: 'rejected',
        resolved_by: 'u1',
        resolved_at: later
      });

      const reopened = await db.conflicts.upsertOpen(newConflict(id, { upstream_value: 'Again' }));
      expect(reopened.id).not.toBe(conflict.id);
      expect(await db.conflicts.listOpenForEntities('default', [id])).toHaveLength(1);
    });

    it('lists by status and filters, most recently changed first', async () => {
      const id = await entity();
      const other = await entity();
      const older = await db.conflicts.upsertOpen(newConflict(id));
      const newer = await db.conflicts.upsertOpen(
        newConflict(other, {
          source: 'import:plm',
          job: 'run-2',
          updated_at: later
        })
      );
      const closed = await db.conflicts.upsertOpen(newConflict(id, { attribute_id: 'a2' }));
      await db.conflicts.closeConflict('default', closed.id, 'dismissed', null, later);

      const ids = (conflicts: ConflictDb[]) => conflicts.map(conflict => conflict.id);
      expect(ids(await db.conflicts.listConflicts('default', { status: 'open' }))).toEqual([
        newer.id,
        older.id
      ]);
      expect(
        ids(
          await db.conflicts.listConflicts('default', {
            status: 'open',
            entity_id: id
          })
        )
      ).toEqual([older.id]);
      expect(
        ids(
          await db.conflicts.listConflicts('default', {
            status: 'open',
            source: 'import:plm'
          })
        )
      ).toEqual([newer.id]);
      expect(
        ids(
          await db.conflicts.listConflicts('default', {
            status: 'open',
            job: 'run-1'
          })
        )
      ).toEqual([older.id]);
      expect(
        ids(
          await db.conflicts.listConflicts('default', {
            status: 'open',
            attribute_id: 'a2'
          })
        )
      ).toEqual([]);
      expect(ids(await db.conflicts.listConflicts('default', { status: 'dismissed' }))).toEqual([
        closed.id
      ]);
      expect(await db.conflicts.getConflict('other', older.id)).toBeNull();
    });

    it('goes with the entity it is on', async () => {
      const id = await entity();
      const conflict = await db.conflicts.upsertOpen(newConflict(id));
      await db.entities.deleteEntity('default', id);
      expect(await db.conflicts.getConflict('default', conflict.id)).toBeNull();
    });
  });
}

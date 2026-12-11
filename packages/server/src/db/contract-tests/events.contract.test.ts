import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordAudit } from '../../domain/audit/auditService';
import { openChangeSet, recordHistory } from '../../domain/history/historyService';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`events (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    /** One change set with a record change, a value audit row and an attribute audit row. */
    const change = (entityId: string, label: string) =>
      db.core.transaction(async tx => {
        const set = await openChangeSet(tx, {
          workspaceId: 'default',
          actor: 'u1',
          source: 'ui'
        });
        await recordHistory(tx, set, [
          {
            entityId,
            kind: 'field',
            targetKey: 'status',
            old: 'draft',
            new: 'active'
          }
        ]);
        await recordAudit(tx, { workspaceId: 'default', actor: 'u1', changeSet: set }, [
          {
            kind: 'value',
            targetId: 'a1',
            action: 'update',
            entityId,
            old: 1,
            new: 2
          },
          {
            kind: 'attribute',
            targetId: 'a1',
            label,
            action: 'update',
            old: { x: 1 },
            new: { x: 2 }
          },
          {
            kind: 'member',
            targetId: 'u2',
            action: 'create',
            new: { roles: ['viewer'] }
          }
        ]);
        return set.sequence;
      });

    it('lists change sets after a position, oldest first, with their changes', async () => {
      expect(await db.events.headSequence('default')).toBe(0);
      const first = await change('e1', 'one');
      const second = await change('e2', 'two');
      const third = await change('e3', 'three');
      expect(await db.events.headSequence('default')).toBe(third);

      const all = await db.events.listChangeSetsAfter('default', 0, 10);
      expect(all.map(set => set.sequence)).toEqual([first, second, third]);
      const [set] = all;
      expect(set).toMatchObject({ actor: 'u1', source: 'ui' });
      expect(set!.created_at).toBeInstanceOf(Date);
      expect(set!.entity_changes).toEqual([
        expect.objectContaining({
          entity_id: 'e1',
          kind: 'field',
          old_value: 'draft',
          new_value: 'active'
        })
      ]);
      // Values come from the record versions, and members and roles are not in the feed
      expect(set!.audit_events.map(event => event.target_kind)).toEqual(['attribute']);
      expect(set!.audit_events[0]).toMatchObject({
        old_value: { x: 1 },
        new_value: { x: 2 }
      });

      const page = await db.events.listChangeSetsAfter('default', first, 1);
      expect(page.map(set => set.sequence)).toEqual([second]);
      expect(await db.events.listChangeSetsAfter('default', third, 10)).toEqual([]);
    });
  });
}

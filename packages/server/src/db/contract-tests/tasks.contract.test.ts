import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { TaskDb } from '../../domain/tasks/db/tasksDatabase';
import { databases } from './databases';

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`tasks repository (${driver})`, () => {
    it('stores scoped assignments and completion, and cascades deleted products', async () => {
      const { db, dispose } = await create();
      try {
        const now = new Date();
        const stamps = { created_at: now, updated_at: now };
        const typeId = randomUUID();
        const familyId = randomUUID();
        const entityId = randomUUID();
        await db.entities.createEntityType({
          id: typeId,
          workspace_id: 'default',
          code: 'product',
          label: 'Product',
          plugin: null,
          sort_order: 0,
          ...stamps
        });
        await db.entities.createFamily({
          id: familyId,
          workspace_id: 'default',
          entity_type_id: typeId,
          code: 'default',
          label: 'Default',
          is_default: true,
          sort_order: 0,
          ...stamps
        });
        await db.entities.createEntity({
          id: entityId,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: null,
          variant_definition_id: null,
          axis_key: null,
          status: 'draft',
          ...stamps
        });
        const task: TaskDb = {
          id: randomUUID(),
          workspace_id: 'default',
          title: 'Enrich',
          instructions: '',
          creator_id: null,
          assignee_kind: 'role',
          assignee_id: 'editor',
          cancelled_at: null,
          updated_at: now
        };
        await db.core.transaction(tx => tx.tasks.insert(task, [entityId]));
        const where = { view: 'assigned', userId: 'nobody' } as const;
        expect(await db.tasks.list('default', { ...where, roleIds: ['editor'] })).toEqual([task]);
        expect(await db.tasks.list('default', { ...where, roleIds: ['viewer'] })).toEqual([]);
        expect(await db.tasks.getTask('other', task.id)).toBeNull();
        expect(await db.tasks.listProducts('other', [task.id])).toEqual([]);

        const product = { task_id: task.id, entity_id: entityId, done_at: now, done_by: null };
        await db.core.transaction(async tx => {
          expect(await tx.tasks.getTask('default', task.id, true)).toEqual(task);
          expect(await tx.tasks.setDone('default', product)).toBe(true);
          await tx.tasks.update({ ...task, assignee_kind: 'user', assignee_id: 'new' });
        });
        expect(
          await db.tasks.list('default', { ...where, userId: 'new', roleIds: [] })
        ).toMatchObject([{ id: task.id, assignee_kind: 'user', assignee_id: 'new' }]);
        expect(await db.tasks.listProducts('default', [task.id])).toEqual([product]);
        await db.entities.deleteEntity('default', entityId);
        expect(await db.tasks.listProducts('default', [task.id])).toEqual([]);
        expect(await db.tasks.setDone('default', product)).toBe(false);
        expect(await db.tasks.getTask('default', task.id)).not.toBeNull();
      } finally {
        await dispose();
      }
    });
  });
}

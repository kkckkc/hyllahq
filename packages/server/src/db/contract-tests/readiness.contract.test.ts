import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-01T13:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`readiness (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let root: string;
    let variant: string;
    let other: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const typeId = randomUUID();
      const familyId = randomUUID();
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
      const entity = async (parent: string | null) => {
        const id = randomUUID();
        await db.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: parent,
          variant_definition_id: null,
          axis_key: null,
          status: 'active',
          created_at: now,
          updated_at: now
        });
        return id;
      };
      root = await entity(null);
      variant = await entity(await entity(root));
      other = await entity(null);
    });

    afterEach(() => dispose());

    const claim = (at = now, id = 'c1', limit = 10) =>
      db.core.transaction(tx => tx.readiness.claimStale(at, later, limit, id));

    it('replaces the rows of a record', async () => {
      const row = { channel: 'web', locale: 'en', status: 'ready' as const };
      await db.readiness.replaceForRoot('default', root, [row, { ...row, locale: 'sv' }]);
      await db.readiness.replaceForRoot('default', root, [{ ...row, status: 'not_ready' }]);
      expect(await db.readiness.listForRoot('default', root)).toEqual([
        { ...row, status: 'not_ready' }
      ]);
      expect(await db.readiness.listForRoot('default', other)).toEqual([]);
    });

    it('marks the root of a variant once', async () => {
      await db.readiness.markStale('default', { entityIds: [variant, root, 'gone'] }, 'a', now);
      expect(await claim()).toEqual([
        { workspace_id: 'default', entity_id: root, token: 'a', claim: 'c1', attempts: 0 }
      ]);
      expect(await claim()).toEqual([]);
    });

    it('takes single records before those of a whole workspace', async () => {
      await db.readiness.markStale('default', {}, 'all', now);
      await db.readiness.markStale('default', { entityIds: [other] }, 'one', now);
      // Marked with the rest again, it keeps its place
      await db.readiness.markStale('default', {}, 'again', now);
      expect((await claim(now, 'c1', 1)).map(stale => stale.entity_id)).toEqual([other]);
      expect((await claim(now, 'c2')).map(stale => stale.entity_id)).toEqual([root]);
    });

    it('tells a claim that was overtaken or marked again', async () => {
      const holds = (stale: Parameters<typeof db.readiness.holdsStale>[0]) =>
        db.core.transaction(tx => tx.readiness.holdsStale(stale));
      await db.readiness.markStale('default', { entityIds: [root] }, 'a', now);
      const [outdated] = await claim();
      const [current] = await claim(later, 'c2');
      expect(await holds(outdated!)).toBe(false);
      expect(await holds(current!)).toBe(true);
      await db.readiness.retryStale({ ...current!, attempts: 1 }, now);
      const [retried] = await claim(now, 'c3');
      expect(retried).toMatchObject({ attempts: 1 });
      await db.readiness.markStale('default', { entityIds: [root] }, 'b', now);
      await db.readiness.clearStale(retried!);
      const [renewed] = await claim(now, 'c4');
      expect(renewed).toMatchObject({ token: 'b', attempts: 0 });
      await db.readiness.clearStale(renewed!);
      expect(await holds(renewed!)).toBe(false);
    });

    it('removes the rows and marks of a deleted record', async () => {
      await db.readiness.replaceForRoot('default', other, [
        { channel: 'web', locale: 'en', status: 'ready' }
      ]);
      await db.readiness.markStale('default', { entityIds: [other] }, 'a', now);
      await db.core.transaction(tx => tx.entities.deleteEntity('default', other));
      expect(await db.readiness.listForRoot('default', other)).toEqual([]);
      expect(await claim()).toEqual([]);
    });
  });
}

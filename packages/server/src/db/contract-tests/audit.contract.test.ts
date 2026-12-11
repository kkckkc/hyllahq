import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEventDb } from '../../domain/audit/db/auditDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const day = (n: number) => new Date(`2026-01-0${n}T12:00:00.000Z`);

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`audit log (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const changeSet = async (id: string, actor: string | null, at: Date) =>
      db.values.createChangeSet({
        id,
        workspace_id: 'default',
        sequence: await db.values.nextSequence('default'),
        actor,
        token: null,
        job: null,
        source: 'ui',
        message: null,
        created_at: at
      });

    const event = (changeSetId: string, overrides: Partial<AuditEventDb> = {}): AuditEventDb => ({
      change_set_id: changeSetId,
      ordinal: 0,
      workspace_id: 'default',
      target_kind: 'attribute',
      target_id: 'a1',
      target_label: 'colour',
      action: 'create',
      schema_version: 1,
      entity_id: null,
      old_value: null,
      new_value: { code: 'colour', options: [{ code: 'red' }] },
      ...overrides
    });

    const filter = { workspaceId: 'default', limit: 50, offset: 0 };

    it('stores events with JSON old and new values, newest first', async () => {
      await changeSet('c1', null, day(1));
      await changeSet('c2', null, day(2));
      await db.audit.insertEvents([event('c1')]);
      await db.audit.insertEvents([
        event('c2', {
          action: 'update',
          schema_version: 2,
          old_value: { label: 'Colour' },
          new_value: { label: 'Color' }
        })
      ]);

      const { items, total } = await db.audit.listEntries(filter);
      expect(total).toBe(2);
      expect(items.map(item => item.sequence)).toEqual([2, 1]);
      expect(items[0]).toMatchObject({
        action: 'update',
        old_value: { label: 'Colour' },
        new_value: { label: 'Color' },
        created_at: day(2)
      });
      expect(items[1]!.new_value).toEqual({
        code: 'colour',
        options: [{ code: 'red' }]
      });
      expect(items[1]!.old_value).toBeNull();
    });

    it('numbers the schema versions of a target from one', async () => {
      expect(await db.audit.nextSchemaVersion('default', 'attribute', 'a1')).toBe(1);
      await changeSet('c1', null, day(1));
      await db.audit.insertEvents([event('c1')]);
      expect(await db.audit.nextSchemaVersion('default', 'attribute', 'a1')).toBe(2);
      expect(await db.audit.nextSchemaVersion('default', 'attribute', 'a2')).toBe(1);
      expect(await db.audit.nextSchemaVersion('default', 'family', 'a1')).toBe(1);
    });

    it('filters, matches text literally and pages with a total', async () => {
      await changeSet('c1', 'u1', day(1));
      await changeSet('c2', 'u2', day(2));
      await changeSet('c3', 'u1', day(3));
      await db.audit.insertEvents([
        event('c1'),
        event('c1', {
          ordinal: 1,
          target_kind: 'family',
          target_id: 'f1',
          target_label: '100%'
        }),
        event('c2', {
          action: 'delete',
          target_label: 'size',
          target_id: 'a2',
          entity_id: 'e1'
        }),
        event('c3', { target_kind: 'value', entity_id: 'e1', target_id: 'a2' })
      ]);

      const total = async (more: object) =>
        (await db.audit.listEntries({ ...filter, ...more })).total;
      expect(await total({})).toBe(4);
      expect(await total({ kind: 'family' })).toBe(1);
      expect(await total({ action: 'delete' })).toBe(1);
      expect(await total({ actor: 'u1' })).toBe(3);
      expect(await total({ targetId: 'a2' })).toBe(2);
      expect(await total({ entityId: 'e1' })).toBe(2);
      expect(await total({ q: 'COL' })).toBe(2);
      expect(await total({ q: '%' })).toBe(1);
      expect(await total({ q: '_' })).toBe(0);
      expect(await total({ from: day(2), to: day(2) })).toBe(1);

      const page = await db.audit.listEntries({
        ...filter,
        limit: 2,
        offset: 3
      });
      expect(page.total).toBe(4);
      expect(page.items).toHaveLength(1);
    });

    it('keeps events apart per workspace', async () => {
      await changeSet('c1', null, day(1));
      await db.audit.insertEvents([event('c1')]);
      expect((await db.audit.listEntries({ ...filter, workspaceId: 'other' })).total).toBe(0);
    });

    it('deletes events from before a date', async () => {
      await changeSet('c1', null, day(1));
      await changeSet('c2', null, day(5));
      await db.audit.insertEvents([event('c1'), event('c2', { target_id: 'a2' })]);

      expect(await db.audit.deleteBefore(day(3))).toBe(1);
      const { items } = await db.audit.listEntries(filter);
      expect(items.map(item => item.target_id)).toEqual(['a2']);
    });
  });
}

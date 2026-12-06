import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttributeDb, AttributeGroupDb } from '../../domain/attributes/db/attributesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const newGroup = (overrides: Partial<AttributeGroupDb> = {}): AttributeGroupDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'general',
  label: 'General',
  sort_order: 0,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newAttribute = (overrides: Partial<AttributeDb> = {}): AttributeDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'colour',
  label: 'Colour',
  description: '',
  type: 'select',
  config: { options: [{ code: 'red', label: 'Red', retired: false }] },
  group_id: null,
  sort_order: 0,
  archived: false,
  created_at: now,
  updated_at: now,
  ...overrides
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`attributes repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('has the default workspace', async () => {
      expect((await db.workspaces.listWorkspaces()).map(w => w.id)).toEqual(['default']);
      expect(await db.workspaces.getWorkspace('nope')).toBeNull();
    });

    it('stores and reads attributes, including config and dates', async () => {
      const attribute = newAttribute();
      await db.attributes.createAttribute(attribute);
      expect(await db.attributes.getAttribute('default', attribute.id)).toEqual(attribute);
    });

    it('requires unique codes within a workspace', async () => {
      await db.attributes.createAttribute(newAttribute());
      expect(await codeOf(db.attributes.createAttribute(newAttribute()))).toBe('unique');
      await db.attributes.createGroup(newGroup());
      expect(await codeOf(db.attributes.createGroup(newGroup()))).toBe('unique');
    });

    it('rejects unknown workspaces and groups', async () => {
      expect(
        await codeOf(db.attributes.createAttribute(newAttribute({ workspace_id: 'other' })))
      ).toBe('foreign');
      expect(
        await codeOf(db.attributes.createAttribute(newAttribute({ group_id: randomUUID() })))
      ).toBe('foreign');
    });

    it('does not find attributes through another workspace', async () => {
      const attribute = newAttribute();
      await db.attributes.createAttribute(attribute);
      expect(await db.attributes.getAttribute('other', attribute.id)).toBeNull();
      expect(await db.attributes.listAttributes('other', true)).toEqual([]);
    });

    it('hides archived attributes unless asked', async () => {
      await db.attributes.createAttribute(newAttribute({ code: 'a' }));
      await db.attributes.createAttribute(newAttribute({ code: 'b', archived: true }));
      expect((await db.attributes.listAttributes('default', false)).map(a => a.code)).toEqual([
        'a'
      ]);
      expect((await db.attributes.listAttributes('default', true)).map(a => a.code)).toEqual([
        'a',
        'b'
      ]);
    });

    it('updates mutable fields only', async () => {
      const attribute = newAttribute();
      await db.attributes.createAttribute(attribute);
      const later = new Date(now.getTime() + 1000);
      expect(
        await db.attributes.updateAttribute({
          id: attribute.id,
          workspace_id: 'default',
          label: 'Color',
          description: 'd',
          config: { options: [] },
          group_id: null,
          sort_order: 3,
          archived: true,
          updated_at: later
        })
      ).toBe(true);
      expect(await db.attributes.getAttribute('default', attribute.id)).toEqual({
        ...attribute,
        label: 'Color',
        description: 'd',
        config: { options: [] },
        sort_order: 3,
        archived: true,
        updated_at: later
      });
      expect(
        await db.attributes.updateAttribute({
          id: randomUUID(),
          workspace_id: 'default',
          label: 'x',
          description: '',
          config: {},
          group_id: null,
          sort_order: 0,
          archived: false,
          updated_at: later
        })
      ).toBe(false);
    });

    it('numbers new items after the last one', async () => {
      expect(await db.attributes.nextAttributeSortOrder('default')).toBe(0);
      await db.attributes.createAttribute(newAttribute({ sort_order: 4 }));
      expect(await db.attributes.nextAttributeSortOrder('default')).toBe(5);
      expect(await db.attributes.nextGroupSortOrder('default')).toBe(0);
    });

    it('ungroups attributes when a group is deleted', async () => {
      const group = newGroup();
      await db.attributes.createGroup(group);
      const attribute = newAttribute({ group_id: group.id });
      await db.attributes.createAttribute(attribute);

      expect(await db.core.transaction(tx => tx.attributes.deleteGroup('default', group.id))).toBe(
        true
      );
      expect(await db.attributes.getGroup('default', group.id)).toBeNull();
      expect((await db.attributes.getAttribute('default', attribute.id))?.group_id).toBeNull();
      expect(await db.attributes.deleteGroup('default', group.id)).toBe(false);
    });
  });
}

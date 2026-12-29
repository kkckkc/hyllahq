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
  labels: { 'sv-SE': 'Allmänt' },
  scope_kind: 'global',
  scope_id: null,
  sort_order: 0,
  sources: null,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newAttribute = (overrides: Partial<AttributeDb> = {}): AttributeDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'colour',
  label: 'Colour',
  labels: { 'sv-SE': 'Färg' },
  description: '',
  type: 'select',
  config: { options: [{ code: 'red', label: 'Red', retired: false }] },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: ['ui', 'rule:*', '*'],
  scope_kind: 'global',
  scope_id: null,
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
        await codeOf(
          (async () => {
            const attribute = newAttribute();
            await db.attributes.createAttribute(attribute);
            await db.attributes.setAttributeGroups('default', attribute.id, [randomUUID()]);
          })()
        )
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
          localizable: true,
          scopable: true,
          key_attribute: true,
          overridable: false,
          sources: ['import:erp', 'ui'],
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
        localizable: true,
        scopable: true,
        key_attribute: true,
        overridable: false,
        sources: ['import:erp', 'ui'],
        scope_kind: 'global',
        scope_id: null,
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
          localizable: false,
          scopable: false,
          key_attribute: false,
          overridable: false,
          sources: ['ui', 'rule:*', '*'],
          sort_order: 0,
          archived: false,
          updated_at: later
        })
      ).toBe(false);
    });

    it('stores a policy that inherits as null, apart from SQL NULL', async () => {
      const attribute = newAttribute({ sources: null });
      await db.attributes.createAttribute(attribute);
      expect((await db.attributes.getAttribute('default', attribute.id))?.sources).toBeNull();
      expect(
        await db.attributes.updateAttribute({
          ...attribute,
          sources: ['ui'],
          updated_at: now
        })
      ).toBe(true);
      expect((await db.attributes.getAttribute('default', attribute.id))?.sources).toEqual(['ui']);
      await db.attributes.updateAttribute({
        ...attribute,
        sources: null,
        updated_at: now
      });
      expect((await db.attributes.getAttribute('default', attribute.id))?.sources).toBeNull();
    });

    it('stores the precedence a group gives its members', async () => {
      const plain = newGroup({ code: 'plain' });
      const erp = newGroup({ code: 'erp', sources: ['import:erp', 'ui'] });
      await db.attributes.createGroup(plain);
      await db.attributes.createGroup(erp);
      expect(await db.attributes.getGroup('default', plain.id)).toEqual(plain);
      expect(await db.attributes.getGroup('default', erp.id)).toEqual(erp);

      const later = new Date(now.getTime() + 1000);
      await db.attributes.updateGroup({
        ...plain,
        sources: ['ui'],
        updated_at: later
      });
      await db.attributes.updateGroup({
        ...erp,
        sources: null,
        updated_at: later
      });
      expect(
        (await db.attributes.listGroups('default')).map(group => [group.code, group.sources])
      ).toEqual([
        ['erp', null],
        ['plain', ['ui']]
      ]);
    });

    it('numbers new items after the last one', async () => {
      expect(await db.attributes.nextAttributeSortOrder('default')).toBe(0);
      await db.attributes.createAttribute(newAttribute({ sort_order: 4 }));
      expect(await db.attributes.nextAttributeSortOrder('default')).toBe(5);
      expect(await db.attributes.nextGroupSortOrder('default')).toBe(0);
    });

    it('puts an attribute in several groups and replaces them', async () => {
      const first = newGroup();
      const second = newGroup({
        id: randomUUID(),
        code: 'logistics',
        sort_order: 1
      });
      await db.attributes.createGroup(first);
      await db.attributes.createGroup(second);
      const attribute = newAttribute();
      await db.attributes.createAttribute(attribute);

      await db.attributes.setAttributeGroups('default', attribute.id, [second.id, first.id]);
      expect(await db.attributes.listMemberships('default')).toEqual([
        { attribute_id: attribute.id, group_id: first.id },
        { attribute_id: attribute.id, group_id: second.id }
      ]);

      await db.attributes.setAttributeGroups('default', attribute.id, [second.id]);
      expect(await db.attributes.listMemberships('default')).toEqual([
        { attribute_id: attribute.id, group_id: second.id }
      ]);
      expect(await db.attributes.listMemberships('other')).toEqual([]);
    });

    it('changes the place of an attribute only', async () => {
      const first = newAttribute({ code: 'first', sort_order: 0 });
      const second = newAttribute({ code: 'second', sort_order: 1 });
      await db.attributes.createAttribute(first);
      await db.attributes.createAttribute(second);
      const later = new Date('2026-01-02T12:00:00.000Z');

      expect(await db.attributes.setAttributeSortOrder('default', first.id, 2, later)).toBe(true);
      expect(await db.attributes.setAttributeSortOrder('other', second.id, 5, later)).toBe(false);
      expect(await db.attributes.listAttributes('default', true)).toEqual([
        second,
        { ...first, sort_order: 2, updated_at: later }
      ]);
    });

    it('removes attributes from a group when it is deleted', async () => {
      const group = newGroup();
      await db.attributes.createGroup(group);
      const attribute = newAttribute();
      await db.attributes.createAttribute(attribute);
      await db.attributes.setAttributeGroups('default', attribute.id, [group.id]);

      expect(await db.core.transaction(tx => tx.attributes.deleteGroup('default', group.id))).toBe(
        true
      );
      expect(await db.attributes.getGroup('default', group.id)).toBeNull();
      expect(await db.attributes.listMemberships('default')).toEqual([]);
      expect(await db.attributes.deleteGroup('default', group.id)).toBe(false);
    });
  });
}

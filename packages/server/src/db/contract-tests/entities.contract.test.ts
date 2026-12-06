import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityDb, EntityTypeDb, FamilyDb } from '../../domain/entities/db/entitiesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const newType = (overrides: Partial<EntityTypeDb> = {}): EntityTypeDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'product',
  label: 'Product',
  plugin: null,
  sort_order: 0,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newFamily = (entityTypeId: string, overrides: Partial<FamilyDb> = {}): FamilyDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  entity_type_id: entityTypeId,
  code: 'default',
  label: 'Default',
  is_default: true,
  sort_order: 0,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newEntity = (
  entityTypeId: string,
  familyId: string,
  overrides: Partial<EntityDb> = {}
): EntityDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  entity_type_id: entityTypeId,
  family_id: familyId,
  parent_id: null,
  variant_definition_id: null,
  axis_key: null,
  status: 'draft',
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
  describe.skipIf(skip)(`entities repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const typeWithFamily = async (code = 'product') => {
      const entityType = newType({ code });
      const family = newFamily(entityType.id);
      await db.entities.createEntityType(entityType);
      await db.entities.createFamily(family);
      return { entityType, family };
    };

    it('round-trips entity types and families', async () => {
      const { entityType, family } = await typeWithFamily();
      expect(await db.entities.getEntityType('default', entityType.id)).toEqual(entityType);
      expect(await db.entities.getEntityTypeByCode('default', 'product')).toEqual(entityType);
      expect(await db.entities.listEntityTypes('default')).toEqual([entityType]);
      expect(await db.entities.getFamily('default', family.id)).toEqual(family);
      expect(await db.entities.getDefaultFamily('default', entityType.id)).toEqual(family);
      expect(await db.entities.listFamilies('default', entityType.id)).toEqual([family]);
    });

    it('keeps plugin types and their namespaced codes', async () => {
      const entityType = newType({ code: 'dpp.battery', plugin: 'dpp' });
      await db.entities.createEntityType(entityType);
      expect(await db.entities.getEntityTypeByCode('default', 'dpp.battery')).toEqual(entityType);
    });

    it('rejects duplicate codes and a second default family', async () => {
      const { entityType } = await typeWithFamily();
      expect(await codeOf(db.entities.createEntityType(newType()))).toBe('unique');
      expect(await codeOf(db.entities.createFamily(newFamily(entityType.id)))).toBe('unique');
      expect(
        await codeOf(
          db.entities.createFamily(newFamily(entityType.id, { code: 'other', is_default: true }))
        )
      ).toBe('unique');
      await db.entities.createFamily(
        newFamily(entityType.id, { code: 'other', is_default: false, sort_order: 1 })
      );
    });

    it('rejects unknown workspaces and types', async () => {
      expect(await codeOf(db.entities.createEntityType(newType({ workspace_id: 'other' })))).toBe(
        'foreign'
      );
      expect(await codeOf(db.entities.createFamily(newFamily(randomUUID())))).toBe('foreign');
    });

    it('is isolated per workspace', async () => {
      const { entityType, family } = await typeWithFamily();
      expect(await db.entities.getEntityType('other', entityType.id)).toBeNull();
      expect(await db.entities.getFamily('other', family.id)).toBeNull();
      expect(await db.entities.listEntityTypes('other')).toEqual([]);
      expect(await db.entities.listEntities('other', {})).toEqual([]);
    });

    it('updates mutable fields only', async () => {
      const { entityType, family } = await typeWithFamily();
      const later = new Date(now.getTime() + 1000);
      expect(
        await db.entities.updateEntityType({
          id: entityType.id,
          workspace_id: 'default',
          label: 'Goods',
          sort_order: 2,
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getEntityType('default', entityType.id)).toEqual({
        ...entityType,
        label: 'Goods',
        sort_order: 2,
        updated_at: later
      });
      expect(
        await db.entities.updateFamily({
          id: family.id,
          workspace_id: 'default',
          label: 'Std',
          sort_order: 1,
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getFamily('default', family.id)).toMatchObject({
        code: 'default',
        label: 'Std',
        is_default: true
      });
      expect(
        await db.entities.updateFamily({
          id: randomUUID(),
          workspace_id: 'default',
          label: 'x',
          sort_order: 0,
          updated_at: later
        })
      ).toBe(false);
    });

    it('numbers new items after the last one', async () => {
      expect(await db.entities.nextEntityTypeSortOrder('default')).toBe(0);
      const { entityType } = await typeWithFamily();
      await db.entities.updateEntityType({
        id: entityType.id,
        workspace_id: 'default',
        label: 'x',
        sort_order: 4,
        updated_at: now
      });
      expect(await db.entities.nextEntityTypeSortOrder('default')).toBe(5);
      expect(await db.entities.nextFamilySortOrder('default', entityType.id)).toBe(1);
    });

    it('stores base groups and family groups in order, and replaces them', async () => {
      const { entityType, family } = await typeWithFamily();
      const groups = ['a', 'b'].map((code, index) => ({
        id: randomUUID(),
        workspace_id: 'default',
        code,
        label: code,
        scope_kind: 'global' as const,
        scope_id: null,
        sort_order: index,
        created_at: now,
        updated_at: now
      }));
      for (const group of groups) await db.attributes.createGroup(group);
      const [a, b] = groups.map(group => group.id) as [string, string];

      await db.entities.setEntityTypeGroups('default', entityType.id, [b, a, b]);
      expect(await db.entities.listEntityTypeGroups('default')).toEqual([
        { owner_id: entityType.id, group_id: b },
        { owner_id: entityType.id, group_id: a }
      ]);
      await db.entities.setEntityTypeGroups('default', entityType.id, [a]);
      expect(await db.entities.listEntityTypeGroups('default')).toEqual([
        { owner_id: entityType.id, group_id: a }
      ]);

      await db.entities.setFamilyGroups('default', family.id, [b]);
      expect(await db.entities.listFamilyGroups('default')).toEqual([
        { owner_id: family.id, group_id: b }
      ]);
      expect(await codeOf(db.entities.setFamilyGroups('default', family.id, [randomUUID()]))).toBe(
        'foreign'
      );

      // Groups in use cannot be deleted
      expect(await codeOf(db.core.transaction(tx => tx.attributes.deleteGroup('default', a)))).toBe(
        'foreign'
      );
    });

    it('creates entities with system fields and lists them with filters', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      const parent = newEntity(entityType.id, family.id);
      const variant = newEntity(entityType.id, family.id, {
        parent_id: parent.id,
        created_at: new Date(now.getTime() + 1)
      });
      const brand = newEntity(other.entityType.id, other.family.id, { status: 'active' });
      for (const entity of [parent, variant, brand]) await db.entities.createEntity(entity);

      expect(await db.entities.getEntity('default', variant.id)).toEqual(variant);
      expect(await db.entities.listEntities('default', {})).toHaveLength(3);
      expect(await db.entities.listEntities('default', { entity_type_id: entityType.id })).toEqual([
        parent,
        variant
      ]);
      expect(await db.entities.listEntities('default', { parent_id: parent.id })).toEqual([
        variant
      ]);
      expect(await db.entities.listEntities('default', { family_id: other.family.id })).toEqual([
        brand
      ]);
    });

    it('rejects a family of another type and a parent of another type', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      expect(
        await codeOf(db.entities.createEntity(newEntity(entityType.id, other.family.id)))
      ).toBe('foreign');

      const brand = newEntity(other.entityType.id, other.family.id);
      await db.entities.createEntity(brand);
      expect(
        await codeOf(
          db.entities.createEntity(newEntity(entityType.id, family.id, { parent_id: brand.id }))
        )
      ).toBe('foreign');
      expect(
        await codeOf(
          db.entities.createEntity(newEntity(entityType.id, family.id, { parent_id: randomUUID() }))
        )
      ).toBe('foreign');
    });

    it('rejects an unknown status', async () => {
      const { entityType, family } = await typeWithFamily();
      const entity = newEntity(entityType.id, family.id, { status: 'gone' as never });
      expect(await codeOf(db.entities.createEntity(entity))).toBe('check');
    });

    it('updates status and family, and only within the type', async () => {
      const { entityType, family } = await typeWithFamily();
      const second = newFamily(entityType.id, { code: 'shoes', is_default: false, sort_order: 1 });
      await db.entities.createFamily(second);
      const other = await typeWithFamily('brand');
      const entity = newEntity(entityType.id, family.id);
      await db.entities.createEntity(entity);
      const later = new Date(now.getTime() + 1000);

      expect(
        await db.entities.updateEntity({
          id: entity.id,
          workspace_id: 'default',
          family_id: second.id,
          parent_id: null,
          axis_key: null,
          status: 'active',
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getEntity('default', entity.id)).toEqual({
        ...entity,
        family_id: second.id,
        status: 'active',
        updated_at: later
      });
      expect(
        await codeOf(
          db.entities.updateEntity({
            id: entity.id,
            workspace_id: 'default',
            family_id: other.family.id,
            parent_id: null,
            axis_key: null,
            status: 'active',
            updated_at: later
          })
        )
      ).toBe('foreign');
    });

    it('deletes a family only while it has no entities', async () => {
      const { entityType } = await typeWithFamily();
      const second = newFamily(entityType.id, { code: 'shoes', is_default: false, sort_order: 1 });
      await db.entities.createFamily(second);
      await db.entities.createEntity(newEntity(entityType.id, second.id));

      expect(
        await codeOf(db.core.transaction(tx => tx.entities.deleteFamily('default', second.id)))
      ).toBe('foreign');
      expect(await db.entities.getFamily('default', second.id)).not.toBeNull();

      const empty = newFamily(entityType.id, { code: 'bags', is_default: false, sort_order: 2 });
      await db.entities.createFamily(empty);
      expect(await db.core.transaction(tx => tx.entities.deleteFamily('default', empty.id))).toBe(
        true
      );
      expect(await db.entities.deleteFamily('default', empty.id)).toBe(false);
    });
  });
}

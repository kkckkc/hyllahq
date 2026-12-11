import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`external identifiers (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityTypeId: string;
    let familyId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      entityTypeId = randomUUID();
      familyId = randomUUID();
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
    });

    afterEach(() => dispose());

    const entity = async (parentId: string | null = null) => {
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: parentId,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      };
      await db.entities.createEntity(created);
      return created.id;
    };

    const add = (entityId: string, system: string, id: string) =>
      db.externalIdentifiers.add({
        workspace_id: 'default',
        system,
        id,
        entity_id: entityId,
        created_at: now
      });

    it('holds any number of identifiers on an entity', async () => {
      const id = await entity();
      await add(id, 'erp', '1001');
      await add(id, 'gtin', '7350000000001');
      await add(id, 'gtin', '7350000000002');
      const list = await db.externalIdentifiers.listForEntity('default', id);
      expect(list.map(item => `${item.system}:${item.id}`)).toEqual([
        'erp:1001',
        'gtin:7350000000001',
        'gtin:7350000000002'
      ]);
      expect(list[0]?.created_at).toEqual(now);
    });

    it('lists the identifiers of several entities at once', async () => {
      const first = await entity();
      const second = await entity();
      await add(first, 'gtin', '7350000000001');
      await add(first, 'erp', '1001');
      await add(second, 'erp', '1002');
      await entity();

      const byEntity = Map.groupBy(
        await db.externalIdentifiers.listForEntities('default', [first, second]),
        item => item.entity_id
      );
      expect(byEntity.get(first)?.map(item => `${item.system}:${item.id}`)).toEqual([
        'erp:1001',
        'gtin:7350000000001'
      ]);
      expect(byEntity.get(second)?.map(item => `${item.system}:${item.id}`)).toEqual(['erp:1002']);
      expect(await db.externalIdentifiers.listForEntities('default', [])).toEqual([]);
    });

    it('is unique within a system, not across systems', async () => {
      const first = await entity();
      const second = await entity();
      await add(first, 'erp', '1001');
      expect(await codeOf(add(second, 'erp', '1001'))).toBe('unique');
      expect(await codeOf(add(first, 'erp', '1001'))).toBe('unique');
      await add(second, 'supplier', '1001');
      expect(await db.externalIdentifiers.listForEntity('default', second)).toHaveLength(1);
    });

    it('attaches to a variant as well as its parent', async () => {
      const parent = await entity();
      const variant = await entity(parent);
      await add(parent, 'erp', 'P-1');
      await add(variant, 'erp', 'P-1-RED');
      expect(await db.externalIdentifiers.findEntityId('default', 'erp', 'P-1')).toBe(parent);
      expect(await db.externalIdentifiers.findEntityId('default', 'erp', 'P-1-RED')).toBe(variant);
      expect(await db.externalIdentifiers.listForEntity('default', parent)).toHaveLength(1);
    });

    it('finds nothing for an unknown identifier', async () => {
      expect(await db.externalIdentifiers.findEntityId('default', 'erp', 'nope')).toBeNull();
    });

    it('rejects an unknown entity', async () => {
      expect(await codeOf(add(randomUUID(), 'erp', '1'))).toBe('foreign');
    });

    it('removes an identifier and frees it for reuse', async () => {
      const first = await entity();
      const second = await entity();
      await add(first, 'erp', '1001');
      expect(await db.externalIdentifiers.remove('default', second, 'erp', '1001')).toBe(false);
      expect(await db.externalIdentifiers.remove('default', first, 'erp', '1001')).toBe(true);
      expect(await db.externalIdentifiers.remove('default', first, 'erp', '1001')).toBe(false);
      await add(second, 'erp', '1001');
      expect(await db.externalIdentifiers.findEntityId('default', 'erp', '1001')).toBe(second);
    });
  });
}

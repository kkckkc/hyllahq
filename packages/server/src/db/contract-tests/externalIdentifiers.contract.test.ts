import { flatSearch } from './flatSearch';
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

    it('keeps the identifier types of an entity type and counts their use', async () => {
      const type = {
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        code: 'sku',
        label: 'SKU',
        format: 'text' as const
      };
      const { entities } = db;
      await entities.createIdentifierType(type);
      await entities.createIdentifierType({ ...type, code: 'erp', label: 'ERP', format: 'digits' });
      expect(await codeOf(entities.createIdentifierType(type))).toBe('unique');
      expect(
        await codeOf(entities.createIdentifierType({ ...type, entity_type_id: randomUUID() }))
      ).toBe('foreign');
      expect(await entities.updateIdentifierType({ ...type, format: 'gtin' })).toBe(true);
      expect(await entities.updateIdentifierType({ ...type, code: 'nope' })).toBe(false);
      const list = await entities.listIdentifierTypes('default', entityTypeId);
      expect(list).toEqual([
        { ...type, format: 'gtin', sort_order: 0 },
        { ...type, code: 'erp', label: 'ERP', format: 'digits', sort_order: 1 }
      ]);
      expect(await entities.listIdentifierTypes('default')).toEqual(list);
      expect(await entities.lockIdentifierType('default', entityTypeId, 'erp')).toEqual(list[1]);
      expect(await entities.lockIdentifierType('default', entityTypeId, 'nope')).toBeNull();

      const parent = await entity();
      await add(parent, 'erp', '1');
      await add(parent, 'erp', '2');
      await add(await entity(parent), 'erp', '3');
      expect(await entities.countIdentifierUse('default', entityTypeId)).toEqual(
        new Map([['erp', 2]])
      );
      expect((await entities.countIdentifierUse('default', randomUUID())).size).toBe(0);
      expect(await entities.deleteIdentifierType('default', entityTypeId, 'sku')).toBe(true);
      expect(await entities.deleteIdentifierType('default', entityTypeId, 'sku')).toBe(false);
    });

    it('finds the records that have an identifier in a system, or whose variants do', async () => {
      const own = await entity();
      const byVariant = await entity();
      await entity();
      await add(own, 'erp', '1');
      await add(await entity(byVariant), 'erp', '2');
      await add(byVariant, 'gtin', '3');
      const search = async (filter: { identifier_system: string; in_catalogs?: string[] }) => {
        const found = await db.entities.searchEntities(
          'default',
          flatSearch({
            entity_type_id: entityTypeId,
            limit: 10,
            offset: 0,
            ...filter
          })
        );
        return found.items.map(item => item.entity.id).sort();
      };
      expect(await search({ identifier_system: 'erp' })).toEqual([own, byVariant].sort());
      expect(await search({ identifier_system: 'gtin' })).toEqual([byVariant]);
      expect(await search({ identifier_system: 'nope' })).toEqual([]);
      expect(await search({ identifier_system: 'erp', in_catalogs: [] })).toEqual([]);
      const facets = await db.entities.countFacets(
        'default',
        flatSearch({ entity_type_id: entityTypeId, identifier_system: 'erp' }),
        ['status']
      );
      expect(facets['status']).toMatchObject([{ value: 'draft', count: 2 }]);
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

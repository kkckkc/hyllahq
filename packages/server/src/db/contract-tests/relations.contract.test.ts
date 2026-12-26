import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RelationDb, RelationTypeDb } from '../../domain/relations/db/relationsDatabase';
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

const relationType = (code: string, overrides: Partial<RelationTypeDb> = {}): RelationTypeDb => ({
  workspace_id: 'default',
  code,
  label: code,
  source_label: code,
  target_label: code,
  source_entity_types: [],
  target_entity_types: [],
  fields: [],
  unique_endpoint_pair: false,
  acyclic: false,
  sort_order: 0,
  created_at: now,
  ...overrides
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`relations (${driver})`, () => {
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

    const entity = async () => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      });
      return id;
    };

    const relation = (
      typeCode: string,
      source: string,
      target: string,
      overrides: Partial<RelationDb> = {}
    ): RelationDb => ({
      workspace_id: 'default',
      id: randomUUID(),
      type_code: typeCode,
      source_entity_id: source,
      target_entity_id: target,
      data: {},
      sort_order: 0,
      created_at: now,
      ...overrides
    });

    it('round-trips a relation type with its structure', async () => {
      const type = relationType('kit', {
        source_entity_types: ['product'],
        fields: [
          {
            key: 'quantity',
            label: 'Quantity',
            kind: 'integer',
            required: true,
            min: 1
          }
        ],
        unique_endpoint_pair: true,
        acyclic: true
      });
      await db.relations.createType(type);
      expect(await db.relations.getType('default', 'kit')).toEqual(type);
      expect(await db.relations.getType('default', 'other')).toBeNull();
    });

    it('lists types by order and rejects a taken code', async () => {
      await db.relations.createType(relationType('b', { sort_order: 1 }));
      await db.relations.createType(relationType('a', { sort_order: 2 }));
      expect((await db.relations.listTypes('default')).map(type => type.code)).toEqual(['b', 'a']);
      expect(await codeOf(db.relations.createType(relationType('a')))).toBe('unique');
    });

    it('updates everything but the code', async () => {
      const type = relationType('cross_sell', { acyclic: true });
      await db.relations.createType(type);
      const changed = {
        ...type,
        label: 'Cross-sell',
        source_label: 'Cross-sells',
        target_label: 'Cross-sold from',
        source_entity_types: ['product'],
        target_entity_types: ['product', 'brand'],
        fields: [{ key: 'note', label: 'Note', kind: 'text' as const, required: false }],
        unique_endpoint_pair: true,
        acyclic: false,
        sort_order: 5
      };
      await db.relations.updateType(changed);
      expect(await db.relations.getType('default', 'cross_sell')).toEqual(changed);
      await db.core.transaction(async tx => {
        expect(await tx.relations.getTypeForUse('default', 'cross_sell')).toEqual(changed);
        expect(await tx.relations.getTypeForUpdate('default', 'cross_sell')).toEqual(changed);
        expect(await tx.relations.getTypeForUpdate('default', 'other')).toBeNull();
      });
    });

    it('counts the entity types at the ends of the relations of a type', async () => {
      await db.relations.createType(relationType('kit'));
      const [a, b, c] = [await entity(), await entity(), await entity()];
      await db.relations.createRelation(relation('kit', a, b));
      await db.relations.createRelation(relation('kit', a, c));
      const [source, target] = await db.relations.countEnds('default', 'kit');
      expect(source).toMatchObject({ side: 'source', count: 2 });
      expect(target).toEqual({ ...source, side: 'target' });
      expect(await db.relations.countEnds('default', 'other')).toEqual([]);
    });

    it('stores relation data and finds relations at both ends', async () => {
      await db.relations.createType(relationType('kit'));
      const [kit, part, other] = [await entity(), await entity(), await entity()];
      const link = relation('kit', kit, part, {
        data: { quantity: 2, note: 'x', on: true }
      });
      await db.relations.createRelation(link);
      await db.relations.createRelation(relation('kit', other, kit));

      expect(await db.relations.getRelation('default', link.id)).toEqual(link);
      expect(await db.relations.listForEntity('default', kit)).toHaveLength(2);
      expect(await db.relations.listForEntity('default', part)).toEqual([link]);
      expect(await db.relations.listByType('default', 'kit')).toHaveLength(2);
      expect(await db.relations.listByType('default', 'none')).toEqual([]);
    });

    it('orders relations by type order, then sort order', async () => {
      await db.relations.createType(relationType('late', { sort_order: 2 }));
      await db.relations.createType(relationType('early', { sort_order: 1 }));
      const [a, b, c] = [await entity(), await entity(), await entity()];
      const second = relation('early', a, c, { sort_order: 2 });
      const first = relation('early', a, b, { sort_order: 1 });
      const last = relation('late', a, b);
      for (const item of [last, second, first]) await db.relations.createRelation(item);
      expect((await db.relations.listForEntity('default', a)).map(item => item.id)).toEqual([
        first.id,
        second.id,
        last.id
      ]);
    });

    it('updates and deletes a relation', async () => {
      await db.relations.createType(relationType('kit'));
      const [a, b] = [await entity(), await entity()];
      const link = relation('kit', a, b);
      await db.relations.createRelation(link);
      await db.relations.updateRelation({
        workspace_id: 'default',
        id: link.id,
        data: { quantity: 3 },
        sort_order: 4
      });
      expect(await db.relations.getRelation('default', link.id)).toMatchObject({
        data: { quantity: 3 },
        sort_order: 4
      });
      expect(await db.relations.deleteRelation('default', link.id)).toBe(true);
      expect(await db.relations.deleteRelation('default', link.id)).toBe(false);
    });

    it('rejects a relation to the same entity, an unknown type and an unknown entity', async () => {
      await db.relations.createType(relationType('kit'));
      const a = await entity();
      expect(await codeOf(db.relations.createRelation(relation('kit', a, a)))).toBe('check');
      const b = await entity();
      expect(await codeOf(db.relations.createRelation(relation('nope', a, b)))).toBe('foreign');
      expect(await codeOf(db.relations.createRelation(relation('kit', a, randomUUID())))).toBe(
        'foreign'
      );
    });

    it('refuses to delete a type that still has relations', async () => {
      await db.relations.createType(relationType('kit'));
      const [a, b] = [await entity(), await entity()];
      const link = relation('kit', a, b);
      await db.relations.createRelation(link);
      expect(await codeOf(db.relations.deleteType('default', 'kit'))).toBe('foreign');
      await db.relations.deleteRelation('default', link.id);
      expect(await db.relations.deleteType('default', 'kit')).toBe(true);
      expect(await db.relations.deleteType('default', 'kit')).toBe(false);
    });
  });
}

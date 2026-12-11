import { randomUUID } from 'node:crypto';
import type { RelationField } from '@hyllahq/api-types/relationsContract';
import type { DatabaseAdapter } from '../../db/database';

const quantity: RelationField = {
  key: 'quantity',
  label: 'Quantity',
  kind: 'integer',
  required: true,
  min: 1
};

const demoTypes = [
  {
    code: 'cross_sell',
    label: 'Cross-sell',
    source: 'Cross-sells',
    target: 'Cross-sold from'
  },
  {
    code: 'accessory',
    label: 'Accessory',
    source: 'Accessories',
    target: 'Accessory of'
  },
  {
    code: 'replacement',
    label: 'Replacement',
    source: 'Replaced by',
    target: 'Replaces',
    unique: true
  },
  {
    code: 'bundle',
    label: 'Bundle',
    source: 'Components',
    target: 'Part of bundles',
    parts: true
  },
  {
    code: 'kit',
    label: 'Kit',
    source: 'Parts',
    target: 'Part of kits',
    parts: true
  }
];

/**
 * Adds the usual association types, plus bundles and kits whose components have a quantity, and
 * links a few of the demo products. Does nothing when the workspace already has relation types.
 * Seed the entities first.
 */
export const seedDemoRelations = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.relations.listTypes(workspaceId)).length > 0) return { types: 0, relations: 0 };

    const now = new Date();
    for (const [index, type] of demoTypes.entries()) {
      await tx.relations.createType({
        workspace_id: workspaceId,
        code: type.code,
        label: type.label,
        source_label: type.source,
        target_label: type.target,
        source_entity_types: [],
        target_entity_types: [],
        fields: type.parts ? [quantity] : [],
        unique_endpoint_pair: type.unique === true || type.parts === true,
        acyclic: type.parts === true,
        sort_order: index,
        created_at: now
      });
    }

    let relations = 0;
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product) {
      const roots = (
        await tx.entities.listEntities(workspaceId, {
          entity_type_id: product.id
        })
      )
        .filter(entity => entity.parent_id === null && entity.status === 'active')
        .sort((a, b) => a.id.localeCompare(b.id));
      const link = async (type: string, from: number, to: number, data = {}) => {
        const source = roots[from];
        const target = roots[to];
        if (!source || !target) return;
        await tx.relations.createRelation({
          workspace_id: workspaceId,
          id: randomUUID(),
          type_code: type,
          source_entity_id: source.id,
          target_entity_id: target.id,
          data,
          sort_order: 0,
          created_at: now
        });
        relations++;
      };
      await link('accessory', 0, 1);
      await link('cross_sell', 1, 2);
      await link('replacement', 2, 0);
      await link('kit', 0, 1, { quantity: 2 });
      await link('kit', 0, 2, { quantity: 1 });
    }
    return { types: demoTypes.length, relations };
  });

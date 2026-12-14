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

    const examples = [
      { type: 'accessory', from: 'ITEM-0001', to: 'ITEM-0013' },
      { type: 'cross_sell', from: 'ITEM-0001', to: 'ITEM-0002' },
      { type: 'replacement', from: 'ITEM-0014', to: 'ITEM-0001' },
      { type: 'bundle', from: 'ITEM-0001', to: 'ITEM-0013', quantity: 1 },
      { type: 'kit', from: 'ITEM-0001', to: 'ITEM-0002', quantity: 2 },
      { type: 'kit', from: 'ITEM-0001', to: 'ITEM-0013', quantity: 1 }
    ];
    let relations = 0;
    for (const [index, example] of examples.entries()) {
      const source = await tx.externalIdentifiers.findEntityId(workspaceId, 'erp', example.from);
      const target = await tx.externalIdentifiers.findEntityId(workspaceId, 'erp', example.to);
      if (!source || !target) continue;
      await tx.relations.createRelation({
        workspace_id: workspaceId,
        id: randomUUID(),
        type_code: example.type,
        source_entity_id: source,
        target_entity_id: target,
        data: example.quantity === undefined ? {} : { quantity: example.quantity },
        sort_order: index,
        created_at: now
      });
      relations++;
    }
    return { types: demoTypes.length, relations };
  });

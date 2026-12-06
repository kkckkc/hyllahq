import type { DatabaseAdapter } from '../../db/database';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

/** Entity types of shared data that products link to with entity reference attributes. */
const referenceTypes = [
  { code: 'brand', label: 'Brand' },
  { code: 'material', label: 'Material' }
];

/**
 * Adds the `product` entity type, with its default family and the demo `general` group as a base
 * group, and the reference entity types `brand` and `material`. Does nothing when `product`
 * exists, so it can be run again. Seed the attributes first.
 */
export const seedDemoEntityTypes = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.entities.getEntityTypeByCode(workspaceId, 'product')) !== null) return false;

    const general = (await tx.attributes.listGroups(workspaceId)).find(
      group => group.code === 'general'
    );
    await createEntityTypeWithDefaultFamily(tx, {
      workspaceId,
      code: 'product',
      label: 'Product',
      plugin: null,
      baseGroupIds: general ? [general.id] : []
    });
    for (const { code, label } of referenceTypes) {
      if ((await tx.entities.getEntityTypeByCode(workspaceId, code)) !== null) continue;
      await createEntityTypeWithDefaultFamily(tx, {
        workspaceId,
        code,
        label,
        plugin: null,
        baseGroupIds: []
      });
    }
    return true;
  });

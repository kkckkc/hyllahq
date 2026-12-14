import type { DatabaseAdapter } from '../../db/database';
import { demoGroups } from '../attributes/demoAttributes';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

/** Entity types of shared data that products link to with entity reference attributes. */
const referenceTypes = [
  { code: 'brand', label: 'Brand' },
  { code: 'material', label: 'Material' }
];

/**
 * Adds `product` with the demo attribute groups and `brand` and `material` with General.
 * Does nothing when `product` exists. Seed the attributes first.
 */
export const seedDemoEntityTypes = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.entities.getEntityTypeByCode(workspaceId, 'product')) !== null) return false;

    const groups = await tx.attributes.listGroups(workspaceId);
    const general = groups.find(group => group.code === 'general');
    await createEntityTypeWithDefaultFamily(tx, {
      workspaceId,
      code: 'product',
      label: 'Product',
      plugin: null,
      baseGroupIds: groups
        .filter(group => demoGroups.some(demo => demo.code === group.code))
        .map(group => group.id)
    });
    for (const { code, label } of referenceTypes) {
      if ((await tx.entities.getEntityTypeByCode(workspaceId, code)) !== null) continue;
      await createEntityTypeWithDefaultFamily(tx, {
        workspaceId,
        code,
        label,
        plugin: null,
        baseGroupIds: general ? [general.id] : []
      });
    }
    return true;
  });

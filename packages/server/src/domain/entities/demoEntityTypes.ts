import type { DatabaseAdapter } from '../../db/database';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

/**
 * Adds the `product` entity type, with its default family and the demo `general` group as a base
 * group. Does nothing when the type exists, so it can be run again. Seed the attributes first.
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
    return true;
  });

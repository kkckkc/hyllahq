import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { DatabaseAdapter } from '../../db/database';
import { demoGroups } from '../attributes/demoAttributes';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

/** Entity types of shared data that products link to with entity reference attributes. */
const referenceTypes: { code: string; label: string; icon: EntityTypeIconId }[] = [
  { code: 'brand', label: 'Brand', icon: 'tag' },
  { code: 'material', label: 'Material', icon: 'layers' }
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
      icon: 'box',
      plugin: null,
      baseGroupIds: groups
        .filter(group => demoGroups.some(demo => demo.code === group.code))
        .map(group => group.id),
      identifierTypes: [
        { code: 'erp', label: 'ERP', format: 'text' },
        { code: 'gtin', label: 'GTIN', format: 'gtin' },
        { code: 'supplier', label: 'Supplier', format: 'text' }
      ],
      primaryIdentifier: { kind: 'identifier_type', code: 'erp' }
    });
    for (const { code, label, icon } of referenceTypes) {
      if ((await tx.entities.getEntityTypeByCode(workspaceId, code)) !== null) continue;
      await createEntityTypeWithDefaultFamily(tx, {
        workspaceId,
        code,
        label,
        icon,
        plugin: null,
        baseGroupIds: general ? [general.id] : []
      });
    }
    return true;
  });

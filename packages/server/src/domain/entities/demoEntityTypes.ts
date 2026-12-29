import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { DatabaseAdapter } from '../../db/database';
import { DEFAULT_ASSET_ROLES } from '../assets/defaultAssetRoles';
import { demoGroups } from '../attributes/demoAttributes';
import { swedishNames } from '../locales/demoLocales';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

/** Entity types of shared data that products link to with entity reference attributes. */
const referenceTypes: {
  code: string;
  label: string;
  sv: string;
  icon: EntityTypeIconId;
  assetRoles: string[];
}[] = [
  {
    code: 'brand',
    label: 'Brand',
    sv: 'Varumärke',
    icon: 'tag',
    assetRoles: ['main', 'gallery', 'lifestyle']
  },
  {
    code: 'material',
    label: 'Material',
    sv: 'Material',
    icon: 'layers',
    assetRoles: [
      'main',
      'gallery',
      'detail',
      'swatch',
      'care_instructions',
      'certificate',
      'test_report'
    ]
  }
];

const rolesOf = (codes: readonly string[]) => codes.map(role => ({ role, kinds: null }));

/**
 * Adds `product` with the demo attribute groups and `brand` and `material` with General.
 * Does nothing when `product` exists. Seed the attributes first.
 */
export const seedDemoEntityTypes = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.entities.getEntityTypeByCode(workspaceId, 'product')) !== null) return false;

    const groups = await tx.attributes.listGroups(workspaceId);
    const general = groups.find(group => group.code === 'general');
    const swedish = await swedishNames(tx, workspaceId);
    await createEntityTypeWithDefaultFamily(tx, {
      workspaceId,
      code: 'product',
      label: 'Product',
      labels: swedish('Produkt'),
      icon: 'box',
      plugin: null,
      baseGroupIds: groups
        .filter(group => demoGroups.some(demo => demo.code === group.code))
        .map(group => group.id),
      assetRoles: rolesOf(DEFAULT_ASSET_ROLES.map(role => role.code)),
      canBeCategorized: true,
      identifierTypes: [
        { code: 'erp', label: 'ERP', format: 'text' },
        { code: 'gtin', label: 'GTIN', format: 'gtin' },
        { code: 'supplier', label: 'Supplier', format: 'text' }
      ],
      primaryIdentifier: { kind: 'identifier_type', code: 'erp' }
    });
    for (const { code, label, sv, icon, assetRoles } of referenceTypes) {
      if ((await tx.entities.getEntityTypeByCode(workspaceId, code)) !== null) continue;
      await createEntityTypeWithDefaultFamily(tx, {
        workspaceId,
        code,
        label,
        labels: swedish(sv),
        icon,
        plugin: null,
        baseGroupIds: general ? [general.id] : [],
        assetRoles: rolesOf(assetRoles)
      });
    }
    return true;
  });

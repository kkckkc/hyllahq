import type { DatabaseAdapter } from '../../db/database';
import type { AssetRoleDb } from './db/assetLinksDatabase';

type DefaultRole = Pick<AssetRoleDb, 'code' | 'label' | 'kinds' | 'single' | 'demote_to'>;

/** The roles a workspace starts with. Migration 038 gives the same ones to existing workspaces. */
export const DEFAULT_ASSET_ROLES: readonly DefaultRole[] = [
  {
    code: 'main',
    label: 'Main image',
    kinds: ['image'],
    single: true,
    demote_to: 'gallery'
  },
  {
    code: 'gallery',
    label: 'Gallery',
    kinds: ['image'],
    single: false,
    demote_to: null
  },
  {
    code: 'detail',
    label: 'Detail',
    kinds: ['image'],
    single: false,
    demote_to: null
  },
  {
    code: 'lifestyle',
    label: 'Lifestyle',
    kinds: ['image'],
    single: false,
    demote_to: null
  },
  {
    code: 'swatch',
    label: 'Swatch',
    kinds: ['image'],
    single: false,
    demote_to: null
  },
  {
    code: 'spin_360',
    label: '360° spin',
    kinds: ['video'],
    single: false,
    demote_to: null
  },
  {
    code: 'product_video',
    label: 'Product video',
    kinds: ['video'],
    single: false,
    demote_to: null
  },
  {
    code: 'size_chart',
    label: 'Size chart',
    kinds: ['document', 'image'],
    single: false,
    demote_to: null
  },
  {
    code: 'care_instructions',
    label: 'Care instructions',
    kinds: ['document'],
    single: false,
    demote_to: null
  },
  {
    code: 'certificate',
    label: 'Certificate',
    kinds: ['document'],
    single: false,
    demote_to: null
  },
  {
    code: 'test_report',
    label: 'Test report',
    kinds: ['document'],
    single: false,
    demote_to: null
  },
  {
    code: 'safety_information',
    label: 'Safety information',
    kinds: ['document'],
    single: false,
    demote_to: null
  }
];

/** Gives a new workspace the default roles. Run in the transaction that creates it. */
/** What a type accepts that takes every default role, each with every kind it takes. */
export const everyDefaultAssetRole = () =>
  DEFAULT_ASSET_ROLES.map(({ code }) => ({ role: code, kinds: null }));

export const seedAssetRoles = async (db: DatabaseAdapter, workspaceId: string, at: Date) => {
  for (const [index, role] of DEFAULT_ASSET_ROLES.entries()) {
    await db.assetLinks.createRole({
      ...role,
      alt_required: false,
      workspace_id: workspaceId,
      sort_order: index,
      created_at: at
    });
  }
};

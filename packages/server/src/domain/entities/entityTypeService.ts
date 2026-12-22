import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityTypeDb, FamilyDb } from './db/entitiesDatabase';

export type NewEntityType = {
  workspaceId: string;
  code: string;
  label: string;
  icon?: EntityTypeDb['icon'];
  plugin: string | null;
  baseGroupIds: string[];
  /** Null accepts every asset role, an empty list none. */
  assetRoles: EntityTypeDb['asset_roles'];
  sortOrder?: number;
};

/**
 * Every entity type has at least one family, so the default one is created together with the
 * type. Run in a transaction. A taken code throws a `unique` DatabaseError.
 */
export const createEntityTypeWithDefaultFamily = async (
  tx: DatabaseAdapter,
  input: NewEntityType
): Promise<{ entityType: EntityTypeDb; family: FamilyDb }> => {
  const now = new Date();
  const entityType: EntityTypeDb = {
    id: randomUUID(),
    workspace_id: input.workspaceId,
    code: input.code,
    label: input.label,
    icon: input.icon ?? null,
    plugin: input.plugin,
    asset_roles: input.assetRoles,
    sort_order: input.sortOrder ?? (await tx.entities.nextEntityTypeSortOrder(input.workspaceId)),
    created_at: now,
    updated_at: now
  };
  await tx.entities.createEntityType(entityType);
  await tx.entities.setEntityTypeGroups(input.workspaceId, entityType.id, input.baseGroupIds);

  const family: FamilyDb = {
    id: randomUUID(),
    workspace_id: input.workspaceId,
    entity_type_id: entityType.id,
    code: 'default',
    label: input.label,
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  };
  await tx.entities.createFamily(family);
  return { entityType, family };
};

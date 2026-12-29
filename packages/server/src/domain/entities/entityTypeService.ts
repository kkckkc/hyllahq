import { randomUUID } from 'node:crypto';
import type { IdentifierType, PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityTypeDb, FamilyDb } from './db/entitiesDatabase';

export type NewEntityType = {
  workspaceId: string;
  code: string;
  label: string;
  /** The name in other locales than the model language. */
  labels?: EntityTypeDb['labels'] | undefined;
  icon?: EntityTypeDb['icon'];
  plugin: string | null;
  baseGroupIds: string[];
  /** The asset roles its records accept; an empty list none. */
  assetRoles: EntityTypeDb['asset_roles'];
  /** Whether its records can be placed in categories; they cannot unless it says so. */
  canBeCategorized?: boolean;
  identifierTypes?: readonly IdentifierType[];
  primaryIdentifier?: PrimaryIdentifier;
  sortOrder?: number;
};

/** Whether the groups are others than before; another order of the same ones is no such change. */
export const hasOtherGroups = (before: string[], after: string[]) =>
  new Set(before).symmetricDifference(new Set(after)).size > 0;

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
    labels: input.labels ?? {},
    icon: input.icon ?? null,
    plugin: input.plugin,
    asset_roles: input.assetRoles,
    can_be_categorized: input.canBeCategorized ?? false,
    sort_order: input.sortOrder ?? (await tx.entities.nextEntityTypeSortOrder(input.workspaceId)),
    created_at: now,
    updated_at: now
  };
  await tx.entities.createEntityType(entityType);
  await tx.entities.setEntityTypeGroups(input.workspaceId, entityType.id, input.baseGroupIds);
  for (const { code, label, format } of input.identifierTypes ?? []) {
    await tx.entities.createIdentifierType({
      workspace_id: input.workspaceId,
      entity_type_id: entityType.id,
      code,
      label,
      format
    });
  }
  if (input.primaryIdentifier) {
    await tx.entities.setPrimaryIdentifier(
      input.workspaceId,
      entityType.id,
      input.primaryIdentifier
    );
  }

  const family: FamilyDb = {
    id: randomUUID(),
    workspace_id: input.workspaceId,
    entity_type_id: entityType.id,
    code: 'default',
    label: input.label,
    labels: input.labels ?? {},
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  };
  await tx.entities.createFamily(family);
  return { entityType, family };
};

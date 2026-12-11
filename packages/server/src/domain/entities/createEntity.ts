import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import type { EntityDb } from './db/entitiesDatabase';
import { recordEntityEvent } from './entityAudit';

/** A record with no parent, as created by the API or an import. */
export const newRootEntity = (
  workspaceId: string,
  entityTypeId: string,
  familyId: string,
  status: EntityStatus,
  variantDefinitionId: string | null = null
): EntityDb => {
  const now = new Date();
  return {
    id: randomUUID(),
    workspace_id: workspaceId,
    entity_type_id: entityTypeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: variantDefinitionId,
    axis_key: null,
    status,
    created_at: now,
    updated_at: now
  };
};

/**
 * Stores a root record in its catalogs and records its creation under the change set. The type,
 * family and catalogs are checked by the caller.
 */
export const insertRootEntity = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet: ChangeSetHandle },
  entity: EntityDb,
  catalogCodes: readonly string[]
) => {
  await tx.entities.createEntity(entity);
  for (const code of catalogCodes) {
    await tx.catalogs.addToCatalog(entity.workspace_id, entity.id, code, entity.created_at);
  }
  await recordEntityEvent(tx, context, 'create', undefined, entity, { after: catalogCodes });
};

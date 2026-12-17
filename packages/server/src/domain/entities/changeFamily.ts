import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import { applyRules, rebuildProjection, subtree } from '../values/valueService';
import { requireFamilyOfType } from './createEntity';
import type { EntityDb } from './db/entitiesDatabase';
import { recordEntityEvent } from './entityAudit';

/** Thrown for a family that cannot be given to the record. */
export const variantFamilyError = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'The family of a tree with a variant definition cannot be changed'
  });

/**
 * Checks that a family can be given to a record: it must be of the record's type, and the family
 * of a tree with a variant definition stays as it is.
 */
export const requireFamilyChange = async (
  db: DatabaseAdapter,
  entity: EntityDb,
  familyId: string
) => {
  await requireFamilyOfType(db, entity.workspace_id, entity.entity_type_id, familyId);
  if (familyId !== entity.family_id && entity.variant_definition_id !== null) {
    throw variantFamilyError();
  }
};

/**
 * Saves a record with changed fields and records it. When the family changes, the projection of
 * the record and everything below it is rebuilt; nothing is deleted, so values outside the new
 * family go dormant and come back if the family is changed back. Call in a transaction, after
 * `requireFamilyChange`.
 */
export const saveEntityUpdate = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  current: EntityDb,
  updated: EntityDb,
  /** Runs after the record is saved and before it is recorded */
  afterSave?: () => Promise<void>
) => {
  await tx.entities.updateEntity(updated);
  await afterSave?.();
  await recordEntityEvent(tx, context, 'update', current, updated);
  if (updated.family_id !== current.family_id) {
    for (const id of await subtree(tx, context.workspaceId, current.id)) {
      await rebuildProjection(tx, context.workspaceId, id);
    }
    await applyRules(tx, context, current.id);
  }
};

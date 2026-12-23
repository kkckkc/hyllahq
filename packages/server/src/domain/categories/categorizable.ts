import type { DatabaseAdapter } from '../../db/database';

/** Whether records of the type can be placed in categories. */
export const isCategorizable = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityTypeId: string
) => (await db.entities.getEntityType(workspaceId, entityTypeId))?.can_be_categorized ?? false;

/** Why a record cannot be placed in categories; null when it can. */
export const placementRefusal = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string
) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  if (entity === null || (await isCategorizable(db, workspaceId, entity.entity_type_id))) {
    return null;
  }
  return 'Records of this type cannot be placed in categories';
};

import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';

/** What a plugin added is changed by the plugin only. */
export const requireNotFromPlugin = ({ plugin }: { plugin: string | null }) => {
  if (plugin !== null) {
    throw new ORPCError('FORBIDDEN', {
      message: `The entity type belongs to plugin '${plugin}' and cannot be changed`
    });
  }
};

/** The same by id; a type that does not exist is left to the caller. */
export const requireTypeNotFromPlugin = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string
) => {
  const entityType = await db.entities.getEntityType(workspace, entityTypeId);
  if (entityType) requireNotFromPlugin(entityType);
};

/** Families, and what is set on them, belong to the plugin of their entity type. */
export const requireFamilyNotFromPlugin = async (
  db: DatabaseAdapter,
  workspace: string,
  familyId: string
) => {
  const family = await db.entities.getFamily(workspace, familyId);
  if (family) await requireTypeNotFromPlugin(db, workspace, family.entity_type_id);
};

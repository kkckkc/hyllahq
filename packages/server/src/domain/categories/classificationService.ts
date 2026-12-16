import type { DatabaseAdapter } from '../../db/database';
import { type ChangeSetHandle, recordChanges } from '../history/historyService';
import { categoryChange } from './categoryHistory';
import type { CategoryDb } from './db/categoriesDatabase';

/**
 * Places an entity in a category, and records it in its history when it was not there. Call in
 * the transaction that makes the change. Returns whether the placement is new.
 */
export const assignCategory = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  entityId: string,
  category: CategoryDb
) => {
  const workspace = context.workspaceId;
  const already = (await tx.categories.listForEntity(workspace, entityId)).some(
    existing => existing.id === category.id
  );
  await tx.categories.addToCategory(workspace, entityId, category.id, new Date());
  if (!already) await recordChanges(tx, context, [categoryChange(entityId, category, false)]);
  return !already;
};

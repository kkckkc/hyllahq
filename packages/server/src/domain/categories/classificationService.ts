import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type ChangeSetHandle, recordChanges } from '../history/historyService';
import { categoryChange } from './categoryHistory';
import type { CategoryDb } from './db/categoriesDatabase';

/** Placing records in a smart category by hand is not possible: its criteria decide. */
export const requireManual = (category: CategoryDb) => {
  if (category.rule !== null) {
    throw new ORPCError('CONFLICT', {
      message: `The category ${category.label} is defined by criteria, so records cannot be added to it or removed from it by hand`
    });
  }
};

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
  requireManual(category);
  const workspace = context.workspaceId;
  const placed = await tx.categories.listForEntity(workspace, entityId);
  const already = placed.some(existing => existing.id === category.id);
  if (!already) {
    if (category.retired_at !== null) {
      throw new ORPCError('CONFLICT', {
        message: `The category ${category.label} is no longer in its taxonomy`
      });
    }
    // In an imported taxonomy a record has one category, which overrides what is mapped
    if ((await tx.categories.getTree(workspace, category.tree_code))?.source) {
      for (const other of placed.filter(item => item.tree_code === category.tree_code)) {
        await tx.categories.removeFromCategory(workspace, entityId, other.id);
        await recordChanges(tx, context, [categoryChange(entityId, other, true)]);
      }
    }
  }
  await tx.categories.addToCategory(workspace, entityId, category.id, new Date());
  if (!already) await recordChanges(tx, context, [categoryChange(entityId, category, false)]);
  return !already;
};

/** Removes a placement and records the change in the enclosing version. */
export const removeCategory = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  entityId: string,
  categoryId: string
) => {
  const category = await tx.categories.getCategory(context.workspaceId, categoryId);
  if (category) requireManual(category);
  if (!(await tx.categories.removeFromCategory(context.workspaceId, entityId, categoryId))) {
    throw new ORPCError('NOT_FOUND', { message: 'The entity is not in the category' });
  }
  if (category) await recordChanges(tx, context, [categoryChange(entityId, category, true)]);
};

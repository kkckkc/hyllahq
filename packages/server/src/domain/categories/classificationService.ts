import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type ChangeSetHandle, recordChanges } from '../history/historyService';
import { placementRefusal } from './categorizable';
import { categoryChange } from './categoryHistory';
import type { CategoryDb } from './db/categoriesDatabase';
import { changeOverride, matchesCriteria, settleMembership } from './smartCategories';

/**
 * Places an entity in a category, and records it in its history when it was not there. In a smart
 * category an entity that does not match the criteria is pinned, and one that was excluded no
 * longer is. Call in the transaction that makes the change. Returns whether the placement is new.
 */
export const assignCategory = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  entityId: string,
  category: CategoryDb
) => {
  const workspace = context.workspaceId;
  const placed = await tx.categories.listForEntity(workspace, entityId);
  const already = placed.some(existing => existing.id === category.id);
  if (!already) {
    const refusal = await placementRefusal(tx, workspace, entityId);
    if (refusal !== null) throw new ORPCError('CONFLICT', { message: refusal });
  }
  if (category.rule !== null) {
    // A pin stays when the record has come to match as well
    const override = await tx.categories.getOverride(workspace, category.id, entityId);
    if (already && override?.kind === 'pin') return false;
    const matches = await matchesCriteria(tx, workspace, category.rule, entityId);
    await changeOverride(tx, context, entityId, category, matches ? null : 'pin');
    await settleMembership(tx, context, entityId, category);
    return !already;
  }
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

const notPlaced = () =>
  new ORPCError('NOT_FOUND', { message: 'The entity is not in the category' });

/**
 * Removes a placement and records the change in the enclosing version. An entity that matches the
 * criteria of a smart category, or may when they cannot be used, is excluded from it; one that was
 * pinned no longer is.
 */
export const removeCategory = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  entityId: string,
  categoryId: string
) => {
  const workspace = context.workspaceId;
  const category = await tx.categories.getCategory(workspace, categoryId);
  if (category !== null && category.rule !== null) {
    const placed = await tx.categories.listForEntity(workspace, entityId);
    if (!placed.some(existing => existing.id === categoryId)) throw notPlaced();
    const matches = await matchesCriteria(tx, workspace, category.rule, entityId);
    await changeOverride(tx, context, entityId, category, matches === false ? null : 'exclude');
    await settleMembership(tx, context, entityId, category);
    return;
  }
  if (!(await tx.categories.removeFromCategory(workspace, entityId, categoryId))) throw notPlaced();
  if (category) await recordChanges(tx, context, [categoryChange(entityId, category, true)]);
};

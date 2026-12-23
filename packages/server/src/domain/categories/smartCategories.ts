import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { openChangeSet, recordChanges } from '../history/historyService';
import { categoryChange } from './categoryHistory';
import { isCategorizable } from './classificationService';
import type { CategoryDb } from './db/categoriesDatabase';

/**
 * The records a rule matches now, whoever asks: the membership of a category is the same for all.
 * None when the type has stopped being one that can be categorized since the rule was made.
 */
export const ruleMatches = async (db: DatabaseAdapter, workspace: string, rule: CategoryRule) =>
  (await isCategorizable(db, workspace, rule.entity_type_id))
    ? await db.entities.searchEntityIds(workspace, rule)
    : [];

/**
 * Places the records a smart category's rule matches in it and takes out those that no longer
 * match, recording each in the history of the record. Call in a transaction. Returns how many
 * records entered and left.
 */
export const reconcileCategory = async (
  tx: DatabaseAdapter,
  workspace: string,
  category: CategoryDb,
  actor: string | null
) => {
  if (category.rule === null) return { added: 0, removed: 0 };
  const matches = new Set(await ruleMatches(tx, workspace, category.rule));
  const placed = new Set(await tx.categories.listEntityIds(workspace, category.id));
  const added = [...matches].filter(id => !placed.has(id));
  const removed = [...placed].filter(id => !matches.has(id));
  if (added.length === 0 && removed.length === 0) return { added: 0, removed: 0 };
  const changeSet = await openChangeSet(tx, { workspaceId: workspace, actor, source: 'rule' });
  const context = { workspaceId: workspace, actor, changeSet };
  const now = new Date();
  for (const id of added) {
    await tx.categories.addToCategory(workspace, id, category.id, now);
    await recordChanges(tx, context, [categoryChange(id, category, false)]);
  }
  for (const id of removed) {
    await tx.categories.removeFromCategory(workspace, id, category.id);
    await recordChanges(tx, context, [categoryChange(id, category, true)]);
  }
  return { added: added.length, removed: removed.length };
};

/** Reconciles every smart category of the workspace, each in its own transaction. */
export const reconcileWorkspace = async (db: DatabaseAdapter, workspace: string) => {
  let changed = 0;
  for (const category of await db.categories.listSmartCategories(workspace)) {
    const { added, removed } = await db.core.transaction(tx =>
      reconcileCategory(tx, workspace, category, null)
    );
    changed += added + removed;
  }
  return changed;
};

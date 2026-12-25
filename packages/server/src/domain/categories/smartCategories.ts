import type { CategoryReason, CategoryRule } from '@hyllahq/api-types/categoriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { type ChangeSetHandle, openChangeSet, recordChanges } from '../history/historyService';
import { isCategorizable } from './categorizable';
import { categoryChange, overrideChange } from './categoryHistory';
import type { CategoryDb, CategoryOverrideDb } from './db/categoriesDatabase';

type OverrideKind = CategoryOverrideDb['kind'];

export type MembershipContext = {
  workspaceId: string;
  actor: string | null;
  changeSet?: ChangeSetHandle;
};

/** The search a rule stands for. */
export const filterOfRule = ({ applies_to, ...criteria }: CategoryRule) => ({
  ...criteria,
  ...(applies_to === 'variants' ? { level: 'variant' as const } : {})
});

/**
 * The records a rule matches now, whoever asks: the membership of a category is the same for all.
 * None when the type has stopped being one that can be categorized since the rule was made.
 */
export const ruleMatches = async (db: DatabaseAdapter, workspace: string, rule: CategoryRule) =>
  (await isCategorizable(db, workspace, rule.entity_type_id))
    ? await db.entities.searchEntityIds(workspace, filterOfRule(rule))
    : [];

/** Whether a rule matches one record now. */
export const matchesRule = async (
  db: DatabaseAdapter,
  workspace: string,
  rule: CategoryRule,
  entityId: string
) =>
  (await isCategorizable(db, workspace, rule.entity_type_id)) &&
  (await db.entities.searchEntityIds(workspace, { ...filterOfRule(rule), ids: [entityId] }))
    .length > 0;

/** Why a record is in a category. */
export const reasonOf = (category: CategoryDb, override: OverrideKind | null): CategoryReason =>
  category.rule === null ? 'manual' : override === 'pin' ? 'pinned' : 'rule';

/** Pins a record in a smart category, excludes it, or with null leaves it to the criteria. */
export const changeOverride = async (
  tx: DatabaseAdapter,
  context: MembershipContext,
  entityId: string,
  category: CategoryDb,
  kind: OverrideKind | null
) => {
  const workspace = context.workspaceId;
  const before = (await tx.categories.getOverride(workspace, category.id, entityId))?.kind ?? null;
  if (before === kind) return;
  if (kind === null) await tx.categories.removeOverride(workspace, category.id, entityId);
  else {
    await tx.categories.setOverride({
      workspace_id: workspace,
      category_id: category.id,
      entity_id: entityId,
      kind,
      created_at: new Date(),
      created_by: context.actor
    });
  }
  await recordChanges(tx, context, [overrideChange(entityId, category, before, kind)]);
};

/**
 * Brings one record in line with a smart category: in when pinned, out when excluded, and
 * otherwise as the criteria say. Does nothing for a manual category.
 */
export const settleMembership = async (
  tx: DatabaseAdapter,
  context: MembershipContext,
  entityId: string,
  category: CategoryDb
) => {
  if (category.rule === null) return;
  const workspace = context.workspaceId;
  const override = await tx.categories.getOverride(workspace, category.id, entityId);
  const belongs = override
    ? override.kind === 'pin'
    : await matchesRule(tx, workspace, category.rule, entityId);
  const placed = (await tx.categories.listForEntity(workspace, entityId)).some(
    existing => existing.id === category.id
  );
  if (belongs === placed) return;
  if (belongs) await tx.categories.addToCategory(workspace, entityId, category.id, new Date());
  else await tx.categories.removeFromCategory(workspace, entityId, category.id);
  await recordChanges(tx, context, [categoryChange(entityId, category, !belongs)]);
};

/** A category that is no longer smart keeps its records, and has no criteria left to override. */
const dropOverrides = async (
  tx: DatabaseAdapter,
  workspace: string,
  category: CategoryDb,
  actor: string | null
) => {
  const overrides = await tx.categories.listOverrides(workspace, category.id);
  if (overrides.length === 0) return;
  const changeSet = await openChangeSet(tx, { workspaceId: workspace, actor });
  const context = { workspaceId: workspace, actor, changeSet };
  for (const { entity_id } of overrides) {
    await changeOverride(tx, context, entity_id, category, null);
  }
};

/**
 * Places the records a smart category's rule matches in it and takes out those that no longer
 * match, except for those pinned or excluded by hand, recording each in the history of the
 * record. Call in a transaction. Returns how many records entered and left.
 */
export const reconcileCategory = async (
  tx: DatabaseAdapter,
  workspace: string,
  category: CategoryDb,
  actor: string | null
) => {
  if (category.rule === null) {
    await dropOverrides(tx, workspace, category, actor);
    return { added: 0, removed: 0 };
  }
  const members = new Set(await ruleMatches(tx, workspace, category.rule));
  for (const { entity_id, kind } of await tx.categories.listOverrides(workspace, category.id)) {
    if (kind === 'pin') members.add(entity_id);
    else members.delete(entity_id);
  }
  const placed = new Set(await tx.categories.listEntityIds(workspace, category.id));
  const added = [...members].filter(id => !placed.has(id));
  const removed = [...placed].filter(id => !members.has(id));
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

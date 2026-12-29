import type { CategoryReason, SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { reconcileCatalog } from '../catalogs/catalogRules';
import { reconcileChannel } from '../channels/channelCriteria';
import { type Filled, listFilled } from '../filters/criteriaGraph';
import { filterProblems, searchFilterOf } from '../filters/filterProblems';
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

/** What the criteria search among, besides their filter. */
export const levelOf = ({ entity_type_id, applies_to }: Omit<SmartCriteria, 'record_filter'>) => ({
  entity_type_id,
  ...(applies_to === 'variants' ? { level: 'variant' as const } : {})
});

/**
 * The records the criteria match now, whoever asks: the membership of a category is the same for
 * all. None when the type has stopped being one that can be categorized since they were made, and
 * null when a condition cannot be used, as then nobody knows.
 */
const criteriaMatches = async (
  db: DatabaseAdapter,
  workspace: string,
  criteria: SmartCriteria,
  among: { ids?: string[] } = {}
) => {
  if (!(await isCategorizable(db, workspace, criteria.entity_type_id))) return [];
  if ((await filterProblems(db, workspace, criteria.record_filter)).length > 0) return null;
  return db.entities.searchEntityIds(workspace, {
    ...levelOf(criteria),
    ...among,
    filter: await searchFilterOf(db, workspace, criteria.record_filter)
  });
};

/** Whether the criteria match one record now; null when they cannot be used. */
export const matchesCriteria = async (
  db: DatabaseAdapter,
  workspace: string,
  criteria: SmartCriteria,
  entityId: string
) => {
  const matches = await criteriaMatches(db, workspace, criteria, { ids: [entityId] });
  return matches && matches.length > 0;
};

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
    : await matchesCriteria(tx, workspace, category.rule, entityId);
  // With criteria that cannot be used it stays where it is
  if (belongs === null) return;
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
 * Places the records a smart category's criteria match in it and takes out those that no longer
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
  const placed = new Set(await tx.categories.listEntityIds(workspace, category.id));
  // With criteria that cannot be used the records stay, but for what was decided by hand
  const matches = await criteriaMatches(tx, workspace, category.rule);
  const members = new Set(matches ?? placed);
  for (const { entity_id, kind } of await tx.categories.listOverrides(workspace, category.id)) {
    if (kind === 'pin') members.add(entity_id);
    else members.delete(entity_id);
  }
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

const reconcile = (
  tx: DatabaseAdapter,
  workspace: string,
  filled: Filled,
  actor: string | null
) => {
  switch (filled.kind) {
    case 'catalog':
      return reconcileCatalog(tx, workspace, filled.catalog, actor);
    case 'channel':
      return reconcileChannel(tx, workspace, filled.channel);
    case 'category':
      return reconcileCategory(tx, workspace, filled.category, actor);
  }
};

/**
 * Reconciles every catalog and category that conditions fill, and channel that they narrow, each after those that its conditions
 * ask for. `run` gives each what to write with.
 */
export const reconcileAll = async (
  db: DatabaseAdapter,
  workspace: string,
  actor: string | null,
  run: <T>(work: (tx: DatabaseAdapter) => Promise<T>) => Promise<T>
) => {
  let changed = 0;
  for (const filled of await listFilled(db, workspace)) {
    const { added, removed } = await run(tx => reconcile(tx, workspace, filled, actor));
    changed += added + removed;
  }
  return changed;
};

/** `reconcileAll` with a transaction for each. */
export const reconcileWorkspace = (db: DatabaseAdapter, workspace: string) =>
  reconcileAll(db, workspace, null, work => db.core.transaction(work));

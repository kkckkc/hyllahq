import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { filterProblems, searchFilterOf } from '../filters/filterProblems';
import { type ChangeSetHandle, openChangeSet, recordChanges } from '../history/historyService';
import { queueRuleRun } from '../rules/queueRuleRun';
import { applyCatalogRules } from '../values/valueService';
import type { CatalogDb } from './db/catalogsDatabase';

/** How many records can move at once before the rules for the catalog run in a job of their own */
const MAX_INLINE = 50;

type Context = {
  workspaceId: string;
  actor: string | null;
  changeSet?: ChangeSetHandle;
};

type Conditions = Pick<CatalogDb, 'criteria'>;

/** The conditions a catalog has for a record; none for a variant, which follows its product. */
export const criterionFor = (
  { criteria }: Conditions,
  { entity_type_id, parent_id }: Pick<EntityDb, 'entity_type_id' | 'parent_id'>
) =>
  parent_id === null
    ? criteria?.find(criterion => criterion.entity_type_id === entity_type_id)
    : undefined;

/**
 * The products the conditions match now, whoever asks: a catalog holds the same for all. Null when
 * a condition cannot be used, as then nobody knows.
 */
export const matchesOf = async (
  db: DatabaseAdapter,
  workspace: string,
  { entity_type_id, record_filter }: CatalogCriterion,
  among: { ids?: string[] } = {}
) => {
  if ((await filterProblems(db, workspace, record_filter)).length > 0) return null;
  return db.entities.searchEntityIds(workspace, {
    entity_type_id,
    ...among,
    filter: await searchFilterOf(db, workspace, record_filter)
  });
};

/** A record that conditions include or no longer do, as its versions hold it. */
const ruleChange = (entityId: string, code: string, included: boolean) => ({
  entityId,
  kind: 'catalog' as const,
  targetKey: code,
  old: included ? null : 'rule',
  new: included ? 'rule' : null
});

/**
 * Brings one record in line with the conditions of a catalog. Does nothing when they are not about
 * it, or when it is included or excluded by hand.
 */
export const settleRecord = async (
  tx: DatabaseAdapter,
  context: Context,
  entity: EntityDb,
  catalog: CatalogDb
) => {
  const criterion = criterionFor(catalog, entity);
  if (criterion === undefined) return;
  const workspace = context.workspaceId;
  const matches = await matchesOf(tx, workspace, criterion, { ids: [entity.id] });
  if (matches === null) return;
  const included = matches.length > 0;
  const changed = included
    ? await tx.catalogs.placeByRule(workspace, entity.id, catalog.code, new Date())
    : await tx.catalogs.removeByRule(workspace, entity.id, catalog.code);
  if (!changed) return;
  await recordChanges(tx, context, [ruleChange(entity.id, catalog.code, included)]);
  await applyCatalogRules(tx, context, entity.id);
};

/**
 * Hands the records of a catalog over when its conditions change. Of a type that gets conditions,
 * what was added by hand is from then on up to them. Of a type that no longer has any, the records
 * stay as if added by hand, and there is nothing left to exclude them from. Call before
 * `reconcileCatalog`, in the same transaction.
 */
export const handOver = async (
  tx: DatabaseAdapter,
  context: Context,
  before: Conditions,
  after: CatalogDb
) => {
  const workspace = context.workspaceId;
  const settings = await tx.catalogs.listSettings(workspace, after.code);
  const has = ({ criteria }: Conditions, type: string) =>
    criteria?.some(criterion => criterion.entity_type_id === type) ?? false;
  const products = settings.filter(row => !row.variant);
  const gained = products.filter(
    row => row.included && has(after, row.entity_type_id) && !has(before, row.entity_type_id)
  );
  await tx.catalogs.markByRule(
    workspace,
    after.code,
    gained.map(row => row.entity_id),
    true
  );
  const kept = settings.filter(row => row.by_rule && !has(after, row.entity_type_id));
  await tx.catalogs.markByRule(
    workspace,
    after.code,
    kept.map(row => row.entity_id),
    false
  );
  const freed = products.filter(
    row => !row.included && has(before, row.entity_type_id) && !has(after, row.entity_type_id)
  );
  if (freed.length === 0) return;
  for (const { entity_id } of freed) {
    await tx.catalogs.setOverride(workspace, entity_id, after.code, null);
  }
  await recordChanges(
    tx,
    context,
    freed.map(({ entity_id }) => ({
      entityId: entity_id,
      kind: 'catalog',
      targetKey: after.code,
      old: false,
      new: null
    }))
  );
};

/** Gives products that joined the catalog what rules set for it by default, and takes it from those that left. */
const runDefaults = async (
  tx: DatabaseAdapter,
  context: Context,
  code: string,
  moved: readonly string[]
) => {
  if (moved.length <= MAX_INLINE) {
    for (const id of moved) await applyCatalogRules(tx, context, id);
    return;
  }
  for (const rule of await tx.rules.listRules(context.workspaceId)) {
    const { catalogs, runs } = rule.definition;
    if (rule.status !== 'active' || runs !== 'on_change' || !catalogs?.includes(code)) continue;
    await queueRuleRun(tx, rule, context.actor === null ? {} : { createdBy: context.actor });
  }
};

/**
 * Puts the products that the conditions of a catalog match in it and takes out those that no longer
 * match, except for those included or excluded by hand, recording each in the history of the
 * record. Call in a transaction. Returns how many joined and left.
 */
export const reconcileCatalog = async (
  tx: DatabaseAdapter,
  workspace: string,
  catalog: CatalogDb,
  actor: string | null
) => {
  if (catalog.criteria === null) return { added: 0, removed: 0 };
  const settings = await tx.catalogs.listSettings(workspace, catalog.code);
  const set = new Set(settings.map(row => row.entity_id));
  const members = new Set<string>();
  const unknown = new Set<string>();
  for (const criterion of catalog.criteria) {
    const matches = await matchesOf(tx, workspace, criterion);
    if (matches === null) unknown.add(criterion.entity_type_id);
    else for (const id of matches) members.add(id);
  }
  const added = [...members].filter(id => !set.has(id));
  const removed = settings
    .filter(
      // With conditions that cannot be used, the products of the type stay
      row => row.by_rule && !members.has(row.entity_id) && !unknown.has(row.entity_type_id)
    )
    .map(row => row.entity_id);
  if (added.length === 0 && removed.length === 0) return { added: 0, removed: 0 };
  const changeSet = await openChangeSet(tx, { workspaceId: workspace, actor, source: 'rule' });
  const context = { workspaceId: workspace, actor, changeSet };
  const now = new Date();
  for (const id of added) {
    if (await tx.catalogs.placeByRule(workspace, id, catalog.code, now))
      await recordChanges(tx, context, [ruleChange(id, catalog.code, true)]);
  }
  for (const id of removed) {
    if (await tx.catalogs.removeByRule(workspace, id, catalog.code))
      await recordChanges(tx, context, [ruleChange(id, catalog.code, false)]);
  }
  await runDefaults(tx, context, catalog.code, [...added, ...removed]);
  return { added: added.length, removed: removed.length };
};

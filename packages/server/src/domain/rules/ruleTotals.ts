import type { Access } from '@hyllahq/api-types/permissions';
import type { RuleTotals } from '@hyllahq/api-types/rulesContract';
import { setImmediate } from 'node:timers/promises';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { visibleTo } from '../workspace/recordAccess';
import type { RuleDb } from './db/rulesDatabase';
import { familyMayMatch } from './ruleConditions';
import { namesSource, parentsFirst, startTrial, tryRule } from './ruleTrial';

/** How long one answer may take before it leaves the rest to the next */
const BUDGET_MS = 2000;

/** How many records are tried in one transaction, which other writes wait for */
const BATCH = 25;

/** The records by the root of their variant tree, in the order of the ids of the roots. */
const treesOf = (records: readonly EntityDb[]) => {
  const parents = new Map(records.map(({ id, parent_id }) => [id, parent_id]));
  const roots = new Map<string, string>();
  const rootOf = (id: string) => {
    const path = new Set<string>();
    let at = id;
    while (!roots.has(at) && !path.has(at)) {
      path.add(at);
      const parent = parents.get(at);
      if (parent == null || !parents.has(parent)) break;
      at = parent;
    }
    const root = roots.get(at) ?? at;
    for (const one of path) roots.set(one, root);
    return root;
  };
  return [...Map.groupBy(records, ({ id }) => rootOf(id))]
    .map(([root, members]) => ({ root, members }))
    .toSorted((a, b) => (a.root < b.root ? -1 : 1));
};

/**
 * Counts what the rule would do to the records the user can see, from the variant tree after
 * `after` for as long as the budget allows. Whole trees are tried together, as variants show what
 * their parents do. Nothing is saved. Give it a rule without problems.
 */
export const ruleTotals = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  existing: RuleDb | null,
  after: string | undefined,
  budgetMs = BUDGET_MS
): Promise<Omit<RuleTotals, 'problem' | 'action_problems'>> => {
  const started = performance.now();
  const trial = await startTrial(db, access, rule, existing);
  const all = await db.entities.listEntities(rule.workspace_id, {
    entity_type_id: rule.entity_type_id
  });
  const counted = new Set(
    (
      await visibleTo(
        db,
        access,
        all.filter(({ status }) => status !== 'archived')
      )
    ).map(({ id }) => id)
  );
  const left = treesOf(all).filter(
    ({ root, members }) =>
      (after === undefined || root > after) && members.some(({ id }) => counted.has(id))
  );
  const mayMatter = ({ id, family_id }: EntityDb) =>
    trial.holders.has(id) || familyMayMatch(rule.definition.record_filter, family_id);

  const totals = { restricted: false, done: 0, matched: 0, set: 0, removed: 0, errors: 0 };
  const skipped = new Map<string, RuleTotals['skipped'][number]>();
  const count = async (records: EntityDb[]) => {
    const reported = new Set(records.flatMap(({ id }) => (counted.has(id) ? [id] : [])));
    for (const record of await tryRule(trial, parentsFirst(records, records), reported)) {
      totals.restricted ||= record.restricted;
      if (record.matches) totals.matched++;
      totals.removed += record.changes.filter(change => change.after === null).length;
      totals.set += record.changes.filter(change => change.after !== null).length;
      totals.errors += record.errors.length;
      for (const { reason, by } of record.skipped) {
        const source = namesSource(reason) ? (by?.source ?? null) : null;
        const key = `${reason}|${source}`;
        const entry = skipped.get(key) ?? { reason, source, count: 0 };
        skipped.set(key, { ...entry, count: entry.count + 1 });
      }
    }
  };

  let index = 0;
  do {
    const batch: EntityDb[] = [];
    while (index < left.length && batch.length < BATCH) {
      const { members } = left[index++]!;
      totals.done += members.filter(({ id }) => counted.has(id)).length;
      if (members.some(mayMatter)) batch.push(...members);
    }
    if (batch.length > 0) await count(batch);
    // SQLite answers at once, so other requests only get their turn when they are given it
    await setImmediate();
  } while (index < left.length && performance.now() - started < budgetMs);

  return {
    ...totals,
    total: counted.size,
    next: index < left.length ? left[index - 1]!.root : null,
    skipped: [...skipped.values()].toSorted((a, b) => b.count - a.count)
  };
};

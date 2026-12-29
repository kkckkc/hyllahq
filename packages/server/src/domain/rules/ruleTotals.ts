import type { Access } from '@hyllahq/api-types/permissions';
import { pairKey } from '@hyllahq/api-types/ruleMap';
import { MAX_UNPAIRED, type RuleTotals } from '@hyllahq/api-types/rulesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { RuleDb } from './db/rulesDatabase';
import { familyMayMatch } from './ruleConditions';
import { BUDGET_MS, countTrees, recordsToCount } from './countTrees';
import { namesSource, parentsFirst, startTrial, tryRule } from './ruleTrial';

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
  const trial = await startTrial(db, access, rule, existing);
  const records = await recordsToCount(db, access, rule);
  const { counted } = records;
  const mayMatter = ({ id, family_id }: EntityDb) =>
    trial.holders.has(id) ||
    (familyMayMatch(rule.definition.record_filter, family_id) &&
      trial.units.some(unit => trial.isFor(unit, id)));

  const totals = { restricted: false, matched: 0, set: 0, removed: 0, errors: 0 };
  const skipped = new Map<string, RuleTotals['skipped'][number]>();
  const unpaired = new Map<string, RuleTotals['unpaired'][number]>();
  const count = async (records: EntityDb[]) => {
    const reported = new Set(records.flatMap(({ id }) => (counted.has(id) ? [id] : [])));
    for (const record of await tryRule(trial, parentsFirst(records, records), reported)) {
      totals.restricted ||= record.restricted;
      if (record.matches) totals.matched++;
      totals.removed += record.changes.filter(change => change.after === null).length;
      totals.set += record.changes.filter(change => change.after !== null).length;
      totals.errors += record.errors.length;
      for (const { target, values = [] } of record.errors) {
        for (const value of values) {
          const key = `${target.attributeId}|${pairKey(value)}`;
          const entry = unpaired.get(key) ?? { attribute_id: target.attributeId, value, count: 0 };
          unpaired.set(key, { ...entry, count: entry.count + 1 });
        }
      }
      for (const { reason, by } of record.skipped) {
        const source = namesSource(reason) ? (by?.source ?? null) : null;
        const key = `${reason}|${source}`;
        const entry = skipped.get(key) ?? { reason, source, count: 0 };
        skipped.set(key, { ...entry, count: entry.count + 1 });
      }
    }
  };

  const { done, next } = await countTrees(records, { after, budgetMs }, mayMatter, count);

  return {
    ...totals,
    total: counted.size,
    done,
    next,
    unpaired: [...unpaired.values()].toSorted((a, b) => b.count - a.count).slice(0, MAX_UNPAIRED),
    unpaired_truncated: unpaired.size > MAX_UNPAIRED,
    failing: 0,
    failing_live: 0,
    skipped: [...skipped.values()].toSorted((a, b) => b.count - a.count)
  };
};

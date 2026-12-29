import type { Access } from '@hyllahq/api-types/permissions';
import type { SkipReason } from '@hyllahq/api-types/rulesContract';
import { isDeepStrictEqual } from 'node:util';
import { MODEL_READS, RECORD_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { orConflict } from '../../utils/orpcHelpers';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { applyRule, entityChain, familyAttributeIds } from '../values/valueService';
import { type ValueReach, valueReachOf } from '../workspace/recordAccess';
import type { RuleDb } from './db/rulesDatabase';
import { familiesAskedFor } from './ruleFamilies';
import { type Address, addressKey, type RuleUnit, ruleSource, unitsOfRule } from './ruleUnits';
import {
  type RuleUnitProblem,
  type RuleUnitSkip,
  shownAt,
  type UnitTrace,
  winnerOf
} from './runRules';

/** A rule to try, saved or not, with what is the same for every record. */
export type RuleTrial = {
  db: DatabaseAdapter;
  rule: RuleDb;
  /** The rule as it is saved, when it is being edited */
  existing: RuleDb | null;
  units: RuleUnit[];
  /** Every address the rule writes or, as it is saved, has written */
  written: Pick<RuleUnit, 'target' | 'inputs'>[];
  /** The records that hold a value of the rule as it is saved */
  holders: ReadonlySet<string>;
  policies: Awaited<ReturnType<typeof policiesByAttribute>>;
  /** Whether the record is where the unit writes: in its catalog, if it has one */
  isFor: (unit: Pick<RuleUnit, 'target'>, id: string) => boolean;
  /** Which values of a record the user can read */
  reachOf: (id: string) => Promise<ValueReach>;
};

export const startTrial = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  existing: RuleDb | null
): Promise<RuleTrial> => {
  const workspace = rule.workspace_id;
  const attributes = await db.attributes.listAttributes(workspace, true);
  const families = await familiesAskedFor(db, workspace, existing ? [rule, existing] : [rule]);
  const units = unitsOfRule(rule, attributes, families);
  const before = existing ? unitsOfRule(existing, attributes, families) : [];
  const members = new Map<string, ReadonlySet<string>>();
  for (const code of rule.definition.catalogs ?? []) {
    members.set(code, new Set(await db.catalogs.listEntityIds(workspace, code)));
  }
  return {
    db,
    rule,
    existing,
    units,
    written: [
      ...new Map([...before, ...units].map(unit => [addressKey(unit.target), unit])).values()
    ],
    holders: new Set(await db.values.listEntityIdsBySource(workspace, ruleSource(rule.code))),
    policies: await policiesByAttribute(db, workspace),
    isFor: ({ target: { catalog } }, id) =>
      catalog === '' || (members.get(catalog)?.has(id) ?? false),
    reachOf: await valueReachOf(db, access, workspace)
  };
};

/**
 * Whether the user can read what the rule writes and all it depends on. What it does elsewhere is
 * left out, as that would tell what the values it reads are.
 */
export const isReadable = (
  { target, inputs }: Pick<RuleUnit, 'target' | 'inputs'>,
  reach: ValueReach
) => [target, ...inputs].every(({ attributeId, locale }) => reach(attributeId, locale));

/** What the conditions of the rule read of a record. */
const readerOf = async (
  db: DatabaseAdapter,
  { rule, policies }: RuleTrial,
  record: string,
  ancestry: string[],
  candidates: ValueCandidateDb[]
) => {
  const allowed = await familyAttributeIds(db, rule.workspace_id, record);
  return (address: Address) =>
    allowed.has(address.attributeId)
      ? shownAt(ancestry, candidates, address, policies)?.value
      : undefined;
};

/** Whether the record meets the conditions of one of the units, as it is now. */
export const matchesNow = async (
  trial: RuleTrial,
  record: EntityDb,
  units: readonly RuleUnit[]
) => {
  const { db, rule } = trial;
  const ancestry = await entityChain(db, rule.workspace_id, record.id);
  const candidates = await db.values.listCandidates(rule.workspace_id, ancestry);
  const read = await readerOf(db, trial, record.id, ancestry, candidates);
  return units.some(unit => trial.isFor(unit, record.id) && (unit.matches?.(read, record) ?? true));
};

export type TriedSkip = RuleUnitSkip & { target: Address };

/** What the rule would do to a record, as far as the user can read it. */
export type TriedRecord = {
  id: string;
  /** Null when it depends on values the user cannot read */
  matches: boolean | null;
  /** Where conditions keep the rule from the record: a condition, by place from 0, per address */
  unmet: { condition: number; target: Address }[];
  changes: { target: Address; before: unknown; after: unknown }[];
  errors: RuleUnitProblem[];
  skipped: TriedSkip[];
  restricted: boolean;
};

/** Carries the outcome out of the transaction it rolls back. */
class TrialRollback extends Error {
  constructor(readonly records: TriedRecord[]) {
    super('rule trial');
  }
}

/**
 * Runs the rule on the records in the order given, which has to have parents before their
 * variants, and tells what became of those in `reported`. The rule is written, run and rolled back
 * in one transaction, so nothing is saved, no job is queued and no version is recorded.
 */
export const tryRule = async (
  trial: RuleTrial,
  records: readonly EntityDb[],
  reported: ReadonlySet<string>
): Promise<TriedRecord[]> => {
  const { db, rule, existing, units, written, holders, policies } = trial;
  const workspaceId = rule.workspace_id;
  const source = ruleSource(rule.code);
  const reaches = new Map<string, ValueReach>();
  for (const id of reported) reaches.set(id, await trial.reachOf(id));

  try {
    await db.core.transaction(async raw => {
      if (existing) await raw.rules.updateRule(rule);
      // One with its code may be saved while the records are counted
      else await orConflict(raw.rules.createRule(rule), 'A rule with this code');
      // Only now, as the rules are among what is kept
      const tx = withCachedReads(withCachedReads(raw, MODEL_READS), RECORD_READS);
      const load = async (id: string) => {
        const ancestry = await entityChain(tx, workspaceId, id);
        return { ancestry, candidates: await tx.values.listCandidates(workspaceId, ancestry) };
      };
      const shown = ({ ancestry, candidates }: Awaited<ReturnType<typeof load>>, at: Address) =>
        shownAt(ancestry, candidates, at, policies);

      // All before the first is run, as a variant shows what its parent does
      const before = new Map<string, Awaited<ReturnType<typeof load>>>();
      for (const { id } of records) before.set(id, await load(id));

      let changeSet: ChangeSetHandle | undefined;
      const context = {
        workspaceId,
        lazyChangeSet: async (on: DatabaseAdapter) => {
          changeSet ??= await openChangeSet(on, { workspaceId, source });
          return changeSet;
        },
        // Never rebuilt: the projections are rolled back too
        staleRecords: new Set<string>()
      };
      const touched = new Set<string>();

      const run = async (record: EntityDb) => {
        const was = before.get(record.id)!;
        const now = was.ancestry.some(id => touched.has(id)) ? await load(record.id) : was;
        const read = await readerOf(tx, trial, record.id, now.ancestry, now.candidates);
        const judged = units.map((unit): UnitTrace => {
          const concerned = trial.isFor(unit, record.id);
          return {
            target: unit.target,
            matches: concerned && (unit.matches?.(read, record) ?? true),
            unmet: concerned ? (unit.unmet?.(read, record) ?? []) : [],
            skip: null
          };
        });
        // Most records of a rule with conditions: it has nothing to write or take back
        if (!holders.has(record.id) && !judged.some(({ matches }) => matches)) {
          return { after: now, traces: judged, problems: [] };
        }
        const traces: UnitTrace[] = [];
        const outcome = await applyRule(tx, context, record.id, rule.code, traces);
        if (outcome.written) touched.add(record.id);
        return {
          after: outcome.written ? await load(record.id) : now,
          traces,
          problems: outcome.problems
        };
      };

      const tried: TriedRecord[] = [];
      for (const record of records) {
        const { after, traces, problems } = await run(record);
        const reach = reaches.get(record.id);
        if (!reach) continue;
        const was = before.get(record.id)!;
        const readable = written.filter(unit => isReadable(unit, reach));
        const keys = new Set(readable.map(({ target }) => addressKey(target)));
        const seen = traces.filter(({ target }) => keys.has(addressKey(target)));

        /** The rule wrote a value that is not the one shown */
        const outranked = (target: Address): RuleUnitSkip | null => {
          const winner = winnerOf(shown(after, target));
          const own = after.candidates.some(
            candidate =>
              candidate.entity_id === record.id &&
              candidate.source === source &&
              candidate.state === 'active' &&
              addressKey({
                attributeId: candidate.attribute_id,
                locale: candidate.locale,
                channel: candidate.channel,
                catalog: candidate.catalog
              }) === addressKey(target)
          );
          return own && winner && winner.source !== source
            ? { reason: 'outranked', message: null, by: winner }
            : null;
        };

        tried.push({
          id: record.id,
          matches: seen.length === 0 ? null : seen.some(({ matches }) => matches),
          unmet: seen.flatMap(({ target, unmet }) =>
            unmet.map(condition => ({ condition, target }))
          ),
          changes: readable.flatMap(({ target }) => {
            const old = shown(was, target)?.value ?? null;
            const value = shown(after, target)?.value ?? null;
            return isDeepStrictEqual(old, value) ? [] : [{ target, before: old, after: value }];
          }),
          errors: problems.filter(({ target }) => keys.has(addressKey(target))),
          skipped: seen.flatMap(({ target, matches, skip }) => {
            const found = matches ? (skip ?? outranked(target)) : null;
            return found ? [{ ...found, target }] : [];
          }),
          restricted: readable.length < written.length
        });
      }
      throw new TrialRollback(tried);
    });
  } catch (error) {
    if (error instanceof TrialRollback) return error.records;
    throw error;
  }
  throw new Error('The trial was not rolled back');
};

/** Reasons that are about another source, which is then worth naming. */
export const namesSource = (reason: SkipReason) => reason === 'has_value' || reason === 'outranked';

/** The records in the order rules run on them: each after its parents. */
export const parentsFirst = (records: readonly EntityDb[], all: readonly EntityDb[]) => {
  const parents = new Map(all.map(entity => [entity.id, entity.parent_id]));
  const depthOf = (id: string) => {
    let depth = 0;
    for (let at = parents.get(id); at && depth <= parents.size; at = parents.get(at)) depth++;
    return depth;
  };
  return records
    .map(entity => ({ entity, depth: depthOf(entity.id) }))
    .toSorted((a, b) => a.depth - b.depth || (a.entity.id < b.entity.id ? -1 : 1))
    .map(({ entity }) => entity);
};

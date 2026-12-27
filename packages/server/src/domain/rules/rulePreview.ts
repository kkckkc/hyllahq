import type { Access } from '@hyllahq/api-types/permissions';
import {
  RULE_PREVIEW_SAMPLE,
  RULE_PREVIEW_SCAN,
  type RulePreview
} from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { recordNames } from '../bulkActions/runRecords';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { applyRule, entityChain, familyAttributeIds } from '../values/valueService';
import { valueReachesOf, visibleTo } from '../workspace/recordAccess';
import type { RuleDb } from './db/rulesDatabase';
import { asksAttributes, familyMayMatch } from './ruleConditions';
import { familiesAskedFor } from './ruleFamilies';
import { type Address, addressKey, ruleSource, unitsOfRule } from './ruleUnits';
import { type RuleUnitProblem, shownAt } from './runRules';

/** Carries the preview out of the transaction it rolls back. */
class PreviewRollback extends Error {
  constructor(readonly records: RulePreview['records']) {
    super('rule preview');
  }
}

const apiScope = (scope: string) => (scope === '' ? unscoped : scope);

/** The records in the order rules run on them: each after its parents. */
const parentsFirst = (records: EntityDb[], all: EntityDb[]) => {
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

/**
 * The first records that meet the conditions of the rule, or hold a value of it that they would
 * lose. Stops looking after a number of records, as each has to be read.
 */
const firstMatching = async (db: DatabaseAdapter, rule: RuleDb, records: EntityDb[]) => {
  const workspace = rule.workspace_id;
  const units = unitsOfRule(
    rule,
    await db.attributes.listAttributes(workspace, true),
    await familiesAskedFor(db, workspace, [rule])
  );
  const policies = await policiesByAttribute(db, workspace);
  const holders = new Set(await db.values.listEntityIdsBySource(workspace, ruleSource(rule.code)));
  const found: EntityDb[] = [];
  for (const record of records.slice(0, RULE_PREVIEW_SCAN)) {
    if (found.length === RULE_PREVIEW_SAMPLE) return { records: found, truncated: false };
    if (holders.has(record.id)) {
      found.push(record);
      continue;
    }
    const ancestry = await entityChain(db, workspace, record.id);
    const allowed = await familyAttributeIds(db, workspace, record.id);
    const candidates = await db.values.listCandidates(workspace, ancestry);
    const read = (address: Address) =>
      allowed.has(address.attributeId)
        ? shownAt(ancestry, candidates, address, policies)?.value
        : undefined;
    if (units.some(unit => unit.matches?.(read, record) ?? true)) found.push(record);
  }
  return {
    records: found,
    truncated: found.length < RULE_PREVIEW_SAMPLE && records.length > RULE_PREVIEW_SCAN
  };
};

/**
 * The records to try: those asked for, or else the first the rule applies to. Only records the
 * user can see.
 */
const recordsToTry = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  ids: readonly string[] | undefined
) => {
  const all = await db.entities.listEntities(rule.workspace_id, {
    entity_type_id: rule.entity_type_id
  });
  const { record_filter } = rule.definition;
  const candidates =
    ids === undefined
      ? all.filter(
          entity => entity.status !== 'archived' && familyMayMatch(record_filter, entity.family_id)
        )
      : all.filter(entity => ids.includes(entity.id));
  const visible = await visibleTo(db, access, parentsFirst(candidates, all));
  if (ids !== undefined) return { records: visible, truncated: false };
  return asksAttributes(record_filter)
    ? firstMatching(db, rule, visible)
    : { records: visible.slice(0, RULE_PREVIEW_SAMPLE), truncated: false };
};

/**
 * What the rule would do to some records, with what it could not work out for each. The rule is
 * written, run and rolled back in one transaction, so nothing is saved, no job is queued and no
 * version is recorded. Give it a rule without problems, with `existing` when it is being edited.
 */
export const previewRule = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  existing: RuleDb | null,
  ids: readonly string[] | undefined
): Promise<Omit<RulePreview, 'problem' | 'action_problems'>> => {
  const workspace = rule.workspace_id;
  const { records, truncated } = await recordsToTry(db, access, rule, ids);
  if (records.length === 0) return { records: [], truncated };
  const recordIds = records.map(record => record.id);
  const attributes = await db.attributes.listAttributes(workspace, true);
  const families = await familiesAskedFor(db, workspace, [rule]);
  const targets = [
    ...new Map(
      unitsOfRule(rule, attributes, families).map(unit => [addressKey(unit.target), unit.target])
    ).values()
  ];
  const reachOf = await valueReachesOf(db, access, workspace, recordIds);
  const nameOf = await recordNames(db, access, workspace, recordIds);

  const shown = async (tx: DatabaseAdapter) => {
    const policies = await policiesByAttribute(tx, workspace);
    const byRecord = new Map<string, Map<string, unknown>>();
    for (const id of recordIds) {
      const ancestry = await entityChain(tx, workspace, id);
      const candidates = await tx.values.listCandidates(workspace, ancestry);
      byRecord.set(
        id,
        new Map(
          targets.map(target => [
            addressKey(target),
            shownAt(ancestry, candidates, target, policies)?.value ?? null
          ])
        )
      );
    }
    return byRecord;
  };

  const readable = (id: string, address: Address) =>
    reachOf(id)(address.attributeId, address.locale);
  const scoped = (address: Address) => ({
    attribute_id: address.attributeId,
    locale: apiScope(address.locale),
    channel: apiScope(address.channel)
  });

  try {
    await db.core.transaction(async tx => {
      const before = await shown(tx);
      if (existing) await tx.rules.updateRule(rule);
      else await tx.rules.createRule(rule);
      const problems = new Map<string, RuleUnitProblem[]>();
      for (const id of recordIds) {
        const outcome = await applyRule(tx, { workspaceId: workspace }, id, rule.code);
        problems.set(id, outcome.problems);
      }
      const after = await shown(tx);
      throw new PreviewRollback(
        recordIds.map(id => ({
          entity_id: id,
          name: nameOf(id),
          changes: targets.flatMap(target => {
            const key = addressKey(target);
            const was = before.get(id)!.get(key);
            const is = after.get(id)!.get(key);
            return readable(id, target) && !isDeepStrictEqual(was, is)
              ? [{ ...scoped(target), before: was, after: is }]
              : [];
          }),
          errors: problems
            .get(id)!
            .filter(problem => readable(id, problem.target))
            .map(problem => ({
              ...scoped(problem.target),
              code: problem.code,
              message: problem.message
            }))
        }))
      );
    });
  } catch (error) {
    if (error instanceof PreviewRollback) return { records: error.records, truncated };
    throw error;
  }
  throw new Error('The preview was not rolled back');
};

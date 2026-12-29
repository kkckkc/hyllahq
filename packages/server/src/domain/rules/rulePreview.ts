import type { Access } from '@hyllahq/api-types/permissions';
import {
  RULE_PREVIEW_SAMPLE,
  RULE_PREVIEW_SCAN,
  type RulePreview
} from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import { recordNames } from '../bulkActions/runRecords';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { provenanceOf } from '../values/valueService';
import { namesFor, toApiProvenance } from '../values/valuesOrpc';
import { visibleTo } from '../workspace/recordAccess';
import type { RuleDb } from './db/rulesDatabase';
import { asksAttributes, familyMayMatch } from './ruleConditions';
import {
  isReadable,
  matchesNow,
  parentsFirst,
  type RuleTrial,
  startTrial,
  type TriedRecord,
  tryRule
} from './ruleTrial';
import type { Address } from './ruleUnits';

const apiScope = (scope: string) => (scope === '' ? unscoped : scope);

const placeOf = ({ locale, channel, catalog }: Address) => ({
  locale: apiScope(locale),
  channel: apiScope(channel),
  catalog: apiScope(catalog)
});

const scoped = (address: Address) => ({
  attribute_id: address.attributeId,
  ...placeOf(address)
});

/**
 * The first records that meet the conditions of the rule, or hold a value of it that they would
 * lose. Stops looking after a number of records, as each has to be read.
 */
const firstMatching = async (trial: RuleTrial, records: EntityDb[]) => {
  const found: EntityDb[] = [];
  let restricted = false;
  for (const record of records.slice(0, RULE_PREVIEW_SCAN)) {
    if (found.length === RULE_PREVIEW_SAMPLE)
      return { records: found, truncated: false, restricted };
    if (trial.holders.has(record.id)) {
      found.push(record);
      continue;
    }
    // Being listed would tell that the record matches
    const reach = await trial.reachOf(record.id);
    const units = trial.units.filter(unit => isReadable(unit, reach));
    if (units.length < trial.units.length) restricted = true;
    if (units.length > 0 && (await matchesNow(trial, record, units))) found.push(record);
  }
  return {
    records: found,
    truncated: found.length < RULE_PREVIEW_SAMPLE && records.length > RULE_PREVIEW_SCAN,
    restricted
  };
};

/**
 * The records to try: those asked for, or else the first the rule applies to. Only records the
 * user can see.
 */
const recordsToTry = async (
  trial: RuleTrial,
  access: Access,
  all: EntityDb[],
  ids: readonly string[] | undefined
) => {
  const { record_filter } = trial.rule.definition;
  const candidates =
    ids === undefined
      ? all.filter(
          entity =>
            entity.status !== 'archived' &&
            familyMayMatch(record_filter, entity.family_id) &&
            (trial.holders.has(entity.id) || trial.units.some(unit => trial.isFor(unit, entity.id)))
        )
      : all.filter(entity => ids.includes(entity.id));
  const visible = await visibleTo(trial.db, access, parentsFirst(candidates, all));
  if (ids !== undefined) return { records: visible, truncated: false, restricted: false };
  return asksAttributes(record_filter)
    ? firstMatching(trial, visible)
    : { records: visible.slice(0, RULE_PREVIEW_SAMPLE), truncated: false, restricted: false };
};

/** The records with their ancestors, which a variant inherits from, each after its parents. */
const withAncestors = (records: readonly EntityDb[], all: EntityDb[]) => {
  const byId = new Map(all.map(entity => [entity.id, entity]));
  const wanted = new Map<string, EntityDb>();
  for (const record of records) {
    let at: EntityDb | undefined = record;
    while (at && !wanted.has(at.id)) {
      wanted.set(at.id, at);
      at = at.parent_id === null ? undefined : byId.get(at.parent_id);
    }
  }
  return parentsFirst([...wanted.values()], all);
};

/** Each condition once, with the places it does not hold in. */
const unmetOf = (unmet: TriedRecord['unmet']) =>
  [...Map.groupBy(unmet, ({ condition }) => condition)]
    .toSorted(([a], [b]) => a - b)
    .map(([condition, found]) => ({
      condition,
      places: [
        ...new Map(
          found.map(({ target }) => [
            `${target.locale}|${target.channel}|${target.catalog}`,
            placeOf(target)
          ])
        ).values()
      ]
    }));

/**
 * What the rule would do to some records, with what it could not work out and what it leaves alone
 * for each. Nothing is saved. Give it a rule without problems, with `existing` when it is being
 * edited.
 */
export const previewRule = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  existing: RuleDb | null,
  ids: readonly string[] | undefined
): Promise<Omit<RulePreview, 'problem' | 'action_problems'>> => {
  const trial = await startTrial(db, access, rule, existing);
  const all = await db.entities.listEntities(rule.workspace_id, {
    entity_type_id: rule.entity_type_id
  });
  const { records, truncated, restricted } = await recordsToTry(trial, access, all, ids);
  if (records.length === 0) return { records: [], truncated, restricted };
  const recordIds = records.map(record => record.id);
  const tried = await tryRule(trial, withAncestors(records, all), new Set(recordIds));
  const nameOf = await recordNames(db, access, rule.workspace_id, recordIds);
  const writers = await namesFor(
    db,
    tried.flatMap(({ skipped }) => skipped.flatMap(({ by }) => by ?? []))
  );
  const byId = new Map(tried.map(record => [record.id, record]));
  return {
    truncated,
    restricted: restricted || tried.some(record => record.restricted),
    records: recordIds.map(id => {
      const { matches, unmet, changes, errors, skipped } = byId.get(id)!;
      return {
        entity_id: id,
        name: nameOf(id),
        matches,
        unmet: unmetOf(unmet),
        changes: changes.map(({ target, before, after }) => ({ ...scoped(target), before, after })),
        errors: errors.map(({ target, code, message }) => ({ ...scoped(target), code, message })),
        skipped: skipped.map(({ target, reason, message, by }) => ({
          ...scoped(target),
          reason,
          message,
          provenance: by && toApiProvenance(provenanceOf(by), writers)
        })),
        failures: []
      };
    })
  };
};

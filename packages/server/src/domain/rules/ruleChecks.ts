import type { AttributeCondition, FamilyCondition } from '@hyllahq/api-types/recordFilter';
import type { RuleCheck, RuleFilter, RuleSeverity } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ReadValue } from '../values/valueService';
import type { ValueReach } from '../workspace/recordAccess';
import type { RuleDb, RuleDefinition } from './db/rulesDatabase';
import { conditionHolds, familyHolds, filterHolds } from './ruleConditions';
import { familiesAskedFor } from './ruleFamilies';

/** A rule that checks values, with what it reads. It never writes any. */
export type Check = Pick<RuleDb, 'id' | 'code' | 'name' | 'entity_type_id'> &
  Pick<RuleCheck, 'requirement' | 'severity' | 'message'> & {
    record_filter: RuleFilter;
    locales: readonly string[];
    channels: readonly string[];
    /** Whether something it reads varies by locale; it is then judged in each of `locales` */
    localized: boolean;
    /** The attributes it reads, by id */
    attributes: ReadonlyMap<string, AttributeDb>;
  };

/** Both the conditions on which records a check is about and on what must hold. */
export const filtersOf = ({
  record_filter,
  check
}: Pick<RuleDefinition, 'record_filter' | 'check'>): RuleFilter[] =>
  check ? [record_filter, check.requirement] : [record_filter];

/**
 * The check of a rule, or null when the rule writes or refers to an attribute or family that is
 * gone: without a condition, it would be about more records.
 */
export const checkOf = (
  rule: RuleDb,
  attributes: readonly AttributeDb[],
  families: ReadonlySet<string>
): Check | null => {
  const { check, record_filter, locales, channels } = rule.definition;
  if (!check) return null;
  const read = new Map<string, AttributeDb>();
  for (const condition of filtersOf(rule.definition).flatMap(({ conditions }) => conditions)) {
    if (condition.field === 'family') {
      if (!condition.values.every(id => families.has(id))) return null;
      continue;
    }
    const attribute = attributes.find(({ id }) => id === condition.attribute_id);
    if (!attribute || attribute.archived) return null;
    read.set(attribute.id, attribute);
  }
  const localized = [...read.values()].some(({ localizable }) => localizable);
  // An attribute has got or lost its locales since, so where to judge it has to be chosen again
  if (localized === locales.includes(unscoped)) return null;
  const { id, code, name, entity_type_id } = rule;
  return {
    id,
    code,
    name,
    entity_type_id,
    ...check,
    record_filter,
    locales,
    channels,
    localized,
    attributes: read
  };
};

/** The checks that are active and can be judged. */
export const loadChecks = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { channel, severity }: { channel?: string; severity?: RuleSeverity } = {}
): Promise<Check[]> => {
  const rules = (await db.rules.listRules(workspaceId)).filter(
    ({ status, definition: { check, channels } }) =>
      status === 'active' &&
      check &&
      (channel === undefined || channels.includes(channel)) &&
      (severity === undefined || check.severity === severity)
  );
  if (rules.length === 0) return [];
  const attributes = await db.attributes.listAttributes(workspaceId, true);
  const families = await familiesAskedFor(db, workspaceId, rules);
  return rules.flatMap(rule => checkOf(rule, attributes, families) ?? []);
};

/**
 * Where a check is judged, of the locales a channel is sent (`''` for none). One that reads
 * nothing with a locale is judged once.
 */
export const judgedLocales = (check: Check, locales: readonly string[]): string[] =>
  check.localized ? locales.filter(locale => check.locales.includes(locale)) : [locales[0] ?? ''];

export type Judgement = {
  /** The conditions on which records it is about that do not hold, by place; none if it applies */
  unmet: number[];
  /** Whether the check is about the record */
  applies: boolean;
  /** The conditions of the requirement that do not hold, by place; none unless it fails */
  failed: number[];
};

/** Judges a record by its family and the values a channel is sent of it in one locale. */
export const judge = (
  {
    record_filter,
    requirement,
    attributes
  }: Pick<Check, 'record_filter' | 'requirement' | 'attributes'>,
  { family_id }: { family_id: string },
  values: readonly Pick<ReadValue, 'attribute_id' | 'value'>[]
): Judgement => {
  const shown = new Map(values.map(({ attribute_id, value }) => [attribute_id, value]));
  const holds = (condition: AttributeCondition | FamilyCondition) =>
    condition.field === 'family'
      ? familyHolds(condition, family_id)
      : conditionHolds(
          condition,
          attributes.get(condition.attribute_id)!,
          shown.get(condition.attribute_id)
        );
  const missed = ({ match, conditions }: RuleFilter) =>
    filterHolds(match, conditions, holds)
      ? null
      : conditions.flatMap((condition, index) => (holds(condition) ? [] : [index]));
  const unmet = missed(record_filter);
  if (unmet !== null) return { unmet, applies: false, failed: [] };
  return { unmet: [], applies: true, failed: missed(requirement) ?? [] };
};

/** The attribute to look at first for a check that failed; null when it is about the family. */
export const attributeToFix = ({ requirement }: Check, failed: readonly number[]) => {
  for (const index of failed) {
    const condition = requirement.conditions[index];
    if (condition?.field === 'attribute') return condition.attribute_id;
  }
  return null;
};

/** All a check was judged on: the attribute and locale of each value, also of those missing. */
export const judgedOn = (
  { attributes }: Check,
  locale: string,
  values: readonly Pick<ReadValue, 'attribute_id' | 'from'>[]
): [attributeId: string, locale: string][] => [
  ...[...attributes.values()].map(({ id, localizable }): [string, string] => [
    id,
    localizable ? locale : ''
  ]),
  ...values
    .filter(({ attribute_id }) => attributes.has(attribute_id))
    .map(({ attribute_id, from }): [string, string] => [attribute_id, from.locale])
];

/** Whether the user can read all a check was judged on, and so may know how it went. */
export const mayKnow = (
  check: Check,
  locale: string,
  values: readonly Pick<ReadValue, 'attribute_id' | 'from'>[],
  reach: ValueReach
) => judgedOn(check, locale, values).every(([id, at]) => reach(id, at));

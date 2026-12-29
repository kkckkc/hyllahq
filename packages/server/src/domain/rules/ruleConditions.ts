import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { defaultSearchEntries } from '@hyllahq/api-types/attributeTypes/values';
import { type MeasurementFamily, normalizeMeasurement } from '@hyllahq/api-types/measurementUnits';
import {
  type AttributeCondition,
  type FamilyCondition,
  isEmptyValue,
  isNegative
} from '@hyllahq/api-types/recordFilter';
import type { RuleFilter } from '@hyllahq/api-types/rulesContract';
import { isDeepStrictEqual } from 'node:util';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { leastCount, numericBound } from '../entities/db/entitiesDatabase';

type Compared = Pick<AttributeDb, 'type' | 'config'>;

/** Types whose values can be lists without an order. */
const UNORDERED = ['multi_select', 'entity_reference'];

/** The value in a form that is the same for values that mean the same. */
const comparable = (value: unknown, { type, config }: Compared): unknown => {
  if (UNORDERED.includes(type) && Array.isArray(value)) return [...new Set(value)].toSorted();
  if (type === 'measurement' && !isEmptyValue(value)) {
    const { amount, unit } = value as { amount: number; unit: string };
    return normalizeMeasurement((config as { family: MeasurementFamily }).family, amount, unit);
  }
  return value;
};

/** Whether two values of an attribute mean the same: 1 kg is 1000 g, and options have no order. */
export const sameValue = (a: unknown, b: unknown, attribute: Compared) =>
  isDeepStrictEqual(comparable(a, attribute), comparable(b, attribute));

const numberOf = (value: unknown, { type, config }: Compared) =>
  findAttributeType(type)?.number?.(value, config) ?? null;

/** What a value is found by in a search, which most conditions are held against. */
const entriesOf = (value: unknown, attribute: Compared) =>
  (findAttributeType(attribute.type)?.searchEntries ?? defaultSearchEntries)(
    value,
    numberOf(value, attribute)
  );

const keysOf = (value: unknown, attribute: Compared) =>
  entriesOf(value, attribute).flatMap(({ key }) => key ?? []);

/** Whether the text has the other in it, ignoring case. */
const containsText = (text: string, part: string) =>
  text.toLowerCase().includes(part.toLowerCase());

/** Whether the value is on the right side of a bound, which compares numbers or else texts. */
const withinBound = (
  value: unknown,
  attribute: Compared,
  bound: string | undefined,
  fits: <T extends number | string>(value: T, bound: T) => boolean
) => {
  if (bound === undefined) return true;
  const limit = numericBound(bound);
  if (limit === null) return keysOf(value, attribute).some(key => fits(key, bound));
  const number = numberOf(value, attribute);
  return number !== null && fits(number, limit);
};

/**
 * Whether a condition on the attribute holds for the value a record shows there. It has to say what
 * a search says, which the shared cases (`filters/conditionCases.ts`) check for both.
 */
export const conditionHolds = (
  condition: AttributeCondition,
  attribute: Compared,
  value: unknown
): boolean => {
  const empty = isEmptyValue(value);
  switch (condition.op) {
    case 'is_empty':
      return empty;
    case 'is_not_empty':
      return !empty;
    case 'any_of':
      return !empty && keysOf(value, attribute).some(key => condition.values.includes(key));
    case 'none_of':
      return !conditionHolds({ ...condition, op: 'any_of' }, attribute, value);
    case 'equals':
      return !empty && sameValue(value, condition.value, attribute);
    case 'not_equals':
      return !conditionHolds({ ...condition, op: 'equals' }, attribute, value);
    case 'contains':
      return (
        !empty &&
        entriesOf(value, attribute).some(
          ({ text }) => text !== null && containsText(text, condition.text)
        )
      );
    case 'not_contains':
      return !conditionHolds({ ...condition, op: 'contains' }, attribute, value);
    case 'at_least':
    case 'at_most': {
      const reached = !empty && keysOf(value, attribute).length >= leastCount(condition);
      return reached === (condition.op === 'at_least');
    }
    case 'range':
      return (
        !empty &&
        withinBound(value, attribute, condition.min, (is, min) => is >= min) &&
        withinBound(value, attribute, condition.max, (is, max) => is <= max)
      );
  }
};

export const familyHolds = ({ op, values }: FamilyCondition, familyId: string) =>
  values.includes(familyId) === (op === 'any_of');

/** Whether the filter holds, given whether each condition does. Without conditions it does. */
export const filterHolds = <C>(
  match: RuleFilter['match'],
  conditions: readonly C[],
  holds: (condition: C) => boolean
) =>
  conditions.length === 0 || (match === 'all' ? conditions.every(holds) : conditions.some(holds));

/** Whether a record of the family can meet the filter, whatever its values are. */
export const familyMayMatch = ({ match, conditions }: RuleFilter, familyId: string) =>
  filterHolds(match, conditions, one => one.field !== 'family' || familyHolds(one, familyId));

export const asksAttributes = ({ conditions }: RuleFilter) =>
  conditions.some(({ field }) => field === 'attribute');

/** The only values that meet the condition, or null when there is no such list. */
const valuesMeeting = (condition: AttributeCondition, { type, config }: Compared) => {
  if (condition.op === 'equals') return [condition.value];
  if (condition.op !== 'any_of') return null;
  if (type === 'boolean') return [true, false].filter(one => condition.values.includes(`${one}`));
  const single =
    type === 'select' ||
    (type === 'entity_reference' && (config as { multiple?: boolean }).multiple !== true);
  return single ? condition.values : null;
};

const within = (values: readonly string[], others: readonly string[]) =>
  values.every(value => others.includes(value));

/** Whether everything in a range ends before the other starts. */
const endsBefore = (max: string | undefined, min: string | undefined) => {
  if (max === undefined || min === undefined) return false;
  const [end, start] = [numericBound(max), numericBound(min)];
  if (end === null && start === null) return max < min;
  return end !== null && start !== null && end < start;
};

/** Whether what the first asks for is what the second rules out. */
const rulesOut = (a: AttributeCondition, b: AttributeCondition, attribute: Compared) => {
  // Without values nothing holds but what asks for something to be missing
  if (a.op === 'is_empty' || (a.op === 'at_most' && a.count === 0)) return !isNegative(b);
  if (a.op === 'at_least' && b.op === 'at_most') return b.count < a.count;
  if (a.op === 'contains' && b.op === 'not_contains') return containsText(a.text, b.text);
  if (a.op === 'any_of' && b.op === 'none_of' && within(a.values, b.values)) return true;
  if (a.op === 'range' && b.op === 'range') return endsBefore(a.max, b.min);
  const values = valuesMeeting(a, attribute);
  return values?.every(value => !conditionHolds(b, attribute, value)) ?? false;
};

const familiesRuleOut = (a: FamilyCondition, b: FamilyCondition) =>
  a.op === 'any_of' && a.values.every(id => !familyHolds(b, id));

type RuleCondition = RuleFilter['conditions'][number];

/** Whether the two can be shown never to hold for one record. */
const contradicts = (a: RuleCondition, b: RuleCondition, attributes: readonly AttributeDb[]) => {
  if (a.field === 'family' && b.field === 'family') {
    return familiesRuleOut(a, b) || familiesRuleOut(b, a);
  }
  if (a.field === 'family' || b.field === 'family') return false;
  if (a.attribute_id !== b.attribute_id) return false;
  const attribute = attributes.find(({ id }) => id === a.attribute_id);
  return attribute !== undefined && (rulesOut(a, b, attribute) || rulesOut(b, a, attribute));
};

/** The ways to meet a filter: lists of conditions of which one has to hold whole. */
const waysToMeet = ({ match, conditions }: RuleFilter): readonly (readonly RuleCondition[])[] =>
  match === 'all' || conditions.length === 0 ? [conditions] : conditions.map(one => [one]);

/**
 * Whether no record can meet both filters. It is only said when it can be shown from two conditions
 * on the same thing, for every way to meet the one and the other.
 */
export const mutuallyExclusive = (
  first: RuleFilter,
  second: RuleFilter,
  attributes: readonly AttributeDb[]
) =>
  waysToMeet(first).every(way =>
    waysToMeet(second).every(other => way.some(a => other.some(b => contradicts(a, b, attributes))))
  );

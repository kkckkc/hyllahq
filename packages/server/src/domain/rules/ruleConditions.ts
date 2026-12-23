import { type MeasurementFamily, normalizeMeasurement } from '@hyllahq/api-types/measurementUnits';
import type { RuleCondition } from '@hyllahq/api-types/rulesContract';
import { isDeepStrictEqual } from 'node:util';
import type { AttributeDb } from '../attributes/db/attributesDatabase';

type Compared = Pick<AttributeDb, 'type' | 'config'>;

/** Whether a record has nothing at an attribute. False and 0 are values. */
export const isEmptyValue = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** The value in a form that is the same for values that mean the same. */
const comparable = (value: unknown, { type, config }: Compared): unknown => {
  if (type === 'multi_select' && Array.isArray(value)) return [...new Set(value)].toSorted();
  if (type === 'measurement' && !isEmptyValue(value)) {
    const { amount, unit } = value as { amount: number; unit: string };
    return normalizeMeasurement((config as { family: MeasurementFamily }).family, amount, unit);
  }
  return value;
};

/** Whether two values of an attribute mean the same: 1 kg is 1000 g, and options have no order. */
export const sameValue = (a: unknown, b: unknown, attribute: Compared) =>
  isDeepStrictEqual(comparable(a, attribute), comparable(b, attribute));

/** Whether a condition on the attribute holds for the value a record shows there. */
export const conditionHolds = (condition: RuleCondition, attribute: Compared, value: unknown) => {
  if (condition.operator === 'is_empty') return isEmptyValue(value);
  if (isEmptyValue(value)) return false;
  return condition.operator === 'is_not_empty' || sameValue(value, condition.value, attribute);
};

const contradicts = (a: RuleCondition, b: RuleCondition, attribute: Compared) => {
  if (a.operator === 'equals' && b.operator === 'equals') {
    return !sameValue(a.value, b.value, attribute);
  }
  return (a.operator === 'is_empty') !== (b.operator === 'is_empty');
};

/** Whether no record can meet both lists, as they ask for different values of one attribute. */
export const mutuallyExclusive = (
  first: readonly RuleCondition[],
  second: readonly RuleCondition[],
  attributes: readonly AttributeDb[]
) =>
  first.some(a => {
    const attribute = attributes.find(candidate => candidate.id === a.attribute_id);
    return (
      attribute !== undefined &&
      second.some(b => b.attribute_id === a.attribute_id && contradicts(a, b, attribute))
    );
  });

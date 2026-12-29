import type { FilterTest } from './definition';
import { findAttributeType } from './registry';

/** A test of an attribute in a filter; being empty or not is one that every type has. */
export type AttributeTest = FilterTest | 'is_empty' | 'is_not_empty';

const COUNTS: readonly AttributeTest[] = ['at_least', 'at_most'];

/**
 * The tests a filter offers for an attribute type; one that is not installed has only emptiness.
 * With its settings, values are not counted for an attribute that holds only one.
 */
export const filterTestsOf = (type: string, config?: unknown): readonly AttributeTest[] => [
  ...(findAttributeType(type)?.filterTests ?? []).filter(
    test =>
      !COUNTS.includes(test) || (config as { multiple?: boolean } | undefined)?.multiple !== false
  ),
  'is_empty',
  'is_not_empty'
];

/**
 * Whether a filter may hold the test. Filters from before there were tests list the values of any
 * type, so `any_of` stays possible wherever a whole value can be compared.
 */
export const acceptsTest = (type: string, test: AttributeTest) => {
  const tests = filterTestsOf(type);
  return tests.includes(test) || (test === 'any_of' && tests.includes('equals'));
};

/** How the type shows as a facet, if it does. */
export const facetKindOf = (type: string) => {
  const tests = filterTestsOf(type);
  return tests.includes('any_of') ? 'choice' : tests.includes('range') ? 'range' : undefined;
};

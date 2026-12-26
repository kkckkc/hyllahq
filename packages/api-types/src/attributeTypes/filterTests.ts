import type { FilterTest } from './definition';
import { findAttributeType } from './registry';

/** A test of an attribute in a filter; being empty or not is one that every type has. */
export type AttributeTest = FilterTest | 'is_empty' | 'is_not_empty';

/** The tests a filter offers for an attribute type; one that is not installed has only emptiness. */
export const filterTestsOf = (type: string): readonly AttributeTest[] => [
  ...(findAttributeType(type)?.filterTests ?? []),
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

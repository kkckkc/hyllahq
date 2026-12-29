import {
  type AttributeCondition,
  type FamilyCondition,
  isEmptyValue,
  isNegative
} from '@hyllahq/api-types/recordFilter';
import type { RuleFilter } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { type CaseTest, conditionCases, oppositeOf } from '../filters/conditionCases';
import {
  conditionHolds,
  familyMayMatch,
  filterHolds,
  mutuallyExclusive,
  sameValue
} from './ruleConditions';

const attribute = (id: string, type = 'text', config = {}) => ({ id, type, config }) as AttributeDb;
const weight = attribute('weight', 'measurement', { family: 'weight', default_unit: 'kg' });
const colours = attribute('colours', 'multi_select');
const colour = attribute('colour', 'select');
const season = attribute('season');
const width = attribute('width', 'number');
const made = attribute('made', 'date');
const attributes = [weight, colours, colour, season, width, made];

const on = (attribute_id: string, test: CaseTest) =>
  ({ field: 'attribute', attribute_id, ...test }) as AttributeCondition;
const equals = (id: string, value: unknown) => on(id, { op: 'equals', value });
const notEquals = (id: string, value: unknown) => on(id, { op: 'not_equals', value });
const isEmpty = (id: string) => on(id, { op: 'is_empty' });
const isNotEmpty = (id: string) => on(id, { op: 'is_not_empty' });
const anyOf = (id: string, ...values: string[]) => on(id, { op: 'any_of', values });
const noneOf = (id: string, ...values: string[]) => on(id, { op: 'none_of', values });
const range = (id: string, min?: string, max?: string) => on(id, { op: 'range', min, max });
const contains = (id: string, text: string) => on(id, { op: 'contains', text });
const notContains = (id: string, text: string) => on(id, { op: 'not_contains', text });
const atLeast = (id: string, count: number) => on(id, { op: 'at_least', count });
const atMost = (id: string, count: number) => on(id, { op: 'at_most', count });
const family = (op: 'any_of' | 'none_of', ...values: string[]): FamilyCondition => ({
  field: 'family',
  op,
  values
});

type Conditions = RuleFilter['conditions'];
const all = (...conditions: Conditions): RuleFilter => ({ match: 'all', conditions });
const any = (...conditions: Conditions): RuleFilter => ({ match: 'any', conditions });

describe('isEmptyValue', () => {
  it('takes false and 0 for values', () => {
    expect([undefined, null, '', []].map(isEmptyValue)).toEqual([true, true, true, true]);
    expect([false, 0, 'x', ['x']].map(isEmptyValue)).toEqual([false, false, false, false]);
  });
});

describe('sameValue', () => {
  it('compares measurements in any unit and options in any order', () => {
    expect(sameValue({ amount: 1, unit: 'kg' }, { amount: 1000, unit: 'g' }, weight)).toBe(true);
    expect(sameValue({ amount: 1, unit: 'kg' }, { amount: 1, unit: 'g' }, weight)).toBe(false);
    expect(sameValue(['red', 'blue'], ['blue', 'red'], colours)).toBe(true);
    expect(sameValue(['red', 'blue'], ['red'], colours)).toBe(false);
    expect(sameValue('Summer', 'summer', season)).toBe(false);
  });
});

describe('conditionHolds', () => {
  it.each(conditionCases)('says what the shared cases say of $type $value', one => {
    const about = attribute('case', one.type, one.config);
    const judge = (test: object, value: unknown) =>
      conditionHolds(on('case', test as CaseTest), about, value);
    for (const [tests, expected] of [
      [one.holds, true],
      [one.fails, false]
    ] as const) {
      for (const test of tests) {
        const said = JSON.stringify(test);
        expect(judge(test, one.value), said).toBe(expected);
        expect(judge(test, undefined), said).toBe(isNegative(test));
        if (!isNegative(test)) continue;
        expect(judge(oppositeOf(test), one.value), said).toBe(!expected);
      }
    }
  });

  it('compares what a search cannot look up', () => {
    const image = attribute('image', 'asset_reference');
    expect(conditionHolds(equals('image', 'a'), image, 'a')).toBe(true);
    expect(conditionHolds(notEquals('image', 'a'), image, 'b')).toBe(true);
    const long = 'x'.repeat(300);
    expect(conditionHolds(equals('season', long), season, long)).toBe(true);
    expect(conditionHolds(equals('season', long), season, `${long}y`)).toBe(false);
  });

  it('holds a range of measurements against the base unit', () => {
    const holds = (amount: number, unit: string) =>
      conditionHolds(range('weight', '1', '2'), weight, { amount, unit });
    expect([holds(1.5, 'kg'), holds(1500, 'g'), holds(1.5, 'g'), holds(3, 'kg')]).toEqual([
      true,
      true,
      false,
      false
    ]);
  });
});

describe('filterHolds', () => {
  it('needs all or any, and nothing when there are no conditions', () => {
    const holds = (one: boolean) => one;
    expect(filterHolds('all', [true, false], holds)).toBe(false);
    expect(filterHolds('any', [true, false], holds)).toBe(true);
    expect(filterHolds('any', [], holds)).toBe(true);
  });
});

describe('familyMayMatch', () => {
  it('only says no when the values cannot matter', () => {
    const shoes = family('any_of', 'shoes');
    expect(familyMayMatch(all(shoes, isEmpty('season')), 'hats')).toBe(false);
    expect(familyMayMatch(any(shoes, isEmpty('season')), 'hats')).toBe(true);
    expect(familyMayMatch(any(shoes), 'hats')).toBe(false);
    expect(familyMayMatch(all(family('none_of', 'shoes')), 'hats')).toBe(true);
    expect(familyMayMatch(any(), 'hats')).toBe(true);
  });
});

describe('mutuallyExclusive', () => {
  const exclusive = (a: RuleFilter, b: RuleFilter) => {
    const said = mutuallyExclusive(a, b, attributes);
    expect(mutuallyExclusive(b, a, attributes)).toBe(said);
    return said;
  };

  it.each<[Conditions[number], Conditions[number]]>([
    [equals('season', 'summer'), equals('season', 'winter')],
    [equals('season', 'summer'), notEquals('season', 'summer')],
    [equals('season', 'summer'), isEmpty('season')],
    [isNotEmpty('season'), isEmpty('season')],
    [anyOf('colours', 'red'), isEmpty('colours')],
    [anyOf('colour', 'red'), anyOf('colour', 'blue', 'green')],
    [anyOf('colour', 'red'), notEquals('colour', 'red')],
    [anyOf('colours', 'red'), noneOf('colours', 'red', 'blue')],
    [anyOf('colours', 'red'), equals('colours', ['blue'])],
    [range('width', '1', '2'), range('width', '3')],
    [range('width', '1', '2'), equals('width', 3)],
    [range('width', '1'), isEmpty('width')],
    [range('made', '2026-01-01'), range('made', undefined, '2025-12-31')],
    [contains('season', 'Summer sale'), notContains('season', 'summer')],
    [contains('season', 'summer'), isEmpty('season')],
    [contains('season', 'summer'), equals('season', 'winter')],
    [notContains('season', 'summer'), equals('season', 'Late summer')],
    [atLeast('colours', 3), atMost('colours', 2)],
    [atLeast('colours', 1), isEmpty('colours')],
    [atMost('colours', 0), isNotEmpty('colours')],
    [atMost('colours', 0), anyOf('colours', 'red')],
    [atLeast('colours', 2), equals('colours', ['red'])],
    [atMost('colours', 1), equals('colours', ['red', 'blue'])],
    [family('any_of', 'a'), family('any_of', 'b')],
    [family('any_of', 'a'), family('none_of', 'a', 'b')]
  ])('knows that %j and %j cannot both hold', (a, b) => {
    expect(exclusive(all(a), all(b))).toBe(true);
    expect(exclusive(all(a, isEmpty('weight')), all(b))).toBe(true);
  });

  it.each<[Conditions[number], Conditions[number]]>([
    [equals('season', 'summer'), equals('season', 'summer')],
    [equals('season', 'summer'), isNotEmpty('season')],
    [equals('season', 'summer'), equals('colours', ['red'])],
    [equals('weight', { amount: 1, unit: 'kg' }), equals('weight', { amount: 1000, unit: 'g' })],
    [notEquals('season', 'summer'), notEquals('season', 'winter')],
    [notEquals('season', 'summer'), isEmpty('season')],
    // A record can have both options
    [anyOf('colours', 'red'), anyOf('colours', 'blue')],
    [anyOf('colours', 'red', 'blue'), noneOf('colours', 'red')],
    [noneOf('colour', 'red'), noneOf('colour', 'blue')],
    [range('width', '1', '2'), range('width', '2', '3')],
    [range('made', '10'), range('made', undefined, '2025-12-31')],
    [contains('season', 'summer'), notContains('season', 'summer sale')],
    [contains('season', 'summer'), contains('season', 'winter')],
    [contains('season', 'summer'), equals('season', 'Summer')],
    [notContains('season', 'summer'), isEmpty('season')],
    [atLeast('colours', 2), atMost('colours', 2)],
    [atMost('colours', 0), isEmpty('colours')],
    [atMost('colours', 0), noneOf('colours', 'red')],
    [atMost('colours', 1), isNotEmpty('colours')],
    [family('any_of', 'a', 'b'), family('any_of', 'b')],
    [family('none_of', 'a'), family('none_of', 'b')],
    [family('any_of', 'a'), equals('season', 'summer')]
  ])('does not say that %j and %j exclude each other', (a, b) => {
    expect(exclusive(all(a), all(b))).toBe(false);
  });

  it('needs every way to meet the one to rule out every way to meet the other', () => {
    const [summer, winter] = [equals('season', 'summer'), equals('season', 'winter')];
    const red = equals('colour', 'red');
    expect(exclusive(any(summer, red), all(winter))).toBe(false);
    expect(exclusive(any(summer, red), all(winter, isEmpty('colour')))).toBe(true);
    expect(exclusive(any(summer, winter), any(isEmpty('season')))).toBe(true);
    expect(exclusive(any(summer, winter), any(isEmpty('season'), red))).toBe(false);
    expect(exclusive(any(), all(summer))).toBe(false);
    expect(exclusive(all(), all())).toBe(false);
  });

  it('never says so of conditions that hold for one of the shared values', () => {
    for (const one of conditionCases) {
      const about = attribute('case', one.type, one.config);
      const tests = conditionCases
        .filter(({ type }) => type === one.type)
        .flatMap(({ holds, fails }) => [...holds, ...fails])
        .map(test => on('case', test));
      for (const value of [one.value, undefined]) {
        const held = tests.filter(test => conditionHolds(test, about, value));
        for (const a of held) {
          for (const b of held) {
            const said = `${one.type}: ${JSON.stringify([a, b])}`;
            expect(mutuallyExclusive(all(a), all(b), [about]), said).toBe(false);
          }
        }
      }
    }
  });
});

import type { RuleCondition } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { isEmptyValue } from '@hyllahq/api-types/recordFilter';
import { conditionHolds, mutuallyExclusive, sameValue } from './ruleConditions';

const attribute = (id: string, type = 'text', config = {}) => ({ id, type, config }) as AttributeDb;
const weight = attribute('weight', 'measurement', { family: 'weight', default_unit: 'kg' });
const colours = attribute('colours', 'multi_select');
const season = attribute('season');
const attributes = [weight, colours, season];

const equals = (attribute_id: string, value: unknown): RuleCondition => ({
  operator: 'equals',
  attribute_id,
  value
});
const isEmpty = (attribute_id: string): RuleCondition => ({ operator: 'is_empty', attribute_id });
const isNotEmpty = (attribute_id: string): RuleCondition => ({
  operator: 'is_not_empty',
  attribute_id
});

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
  it('tests a value', () => {
    expect(conditionHolds(equals('season', 'summer'), season, 'summer')).toBe(true);
    expect(conditionHolds(equals('season', 'summer'), season, undefined)).toBe(false);
    expect(conditionHolds(equals('weight', { amount: 1, unit: 'kg' }), weight, null)).toBe(false);
    expect(conditionHolds(isEmpty('season'), season, undefined)).toBe(true);
    expect(conditionHolds(isEmpty('season'), season, false)).toBe(false);
    expect(conditionHolds(isNotEmpty('season'), season, 0)).toBe(true);
    expect(conditionHolds(isNotEmpty('season'), season, undefined)).toBe(false);
  });
});

describe('mutuallyExclusive', () => {
  const exclusive = (a: RuleCondition[], b: RuleCondition[]) =>
    [mutuallyExclusive(a, b, attributes), mutuallyExclusive(b, a, attributes)] as const;

  it('needs one attribute that cannot meet both', () => {
    const summer = equals('season', 'summer');
    expect(exclusive([summer], [equals('season', 'winter')])).toEqual([true, true]);
    expect(exclusive([summer], [isEmpty('season')])).toEqual([true, true]);
    expect(exclusive([isNotEmpty('season')], [isEmpty('season')])).toEqual([true, true]);

    expect(exclusive([summer], [summer])).toEqual([false, false]);
    expect(exclusive([summer], [isNotEmpty('season')])).toEqual([false, false]);
    expect(exclusive([summer], [])).toEqual([false, false]);
    expect(exclusive([summer], [equals('colours', ['red'])])).toEqual([false, false]);
    expect(
      exclusive(
        [equals('weight', { amount: 1, unit: 'kg' })],
        [equals('weight', { amount: 1000, unit: 'g' })]
      )
    ).toEqual([false, false]);
  });
});

import { describe, expect, it } from 'vitest';
import type { AttributeCondition, FamilyCondition } from './recordFilter';
import { fromOldRule, toOldRule } from './ruleFilterConversion';
import { type OldRuleCondition, ruleInputSchema } from './rulesContract';

const conditions: OldRuleCondition[] = [
  { operator: 'equals', attribute_id: 'a', value: ['red'] },
  { operator: 'is_empty', attribute_id: 'b' },
  { operator: 'is_not_empty', attribute_id: 'c' }
];
const family: FamilyCondition = { field: 'family', op: 'any_of', values: ['f', 'g'] };
const attribute = (rest: object) =>
  ({ field: 'attribute', attribute_id: 'a', ...rest }) as AttributeCondition;

describe('the filter of a rule in the old form', () => {
  it('asks the same, and goes back', () => {
    const old = { family_ids: ['f', 'g'], conditions };
    const filter = fromOldRule(old);
    expect(filter).toEqual({
      match: 'all',
      conditions: [
        family,
        attribute({ op: 'equals', value: ['red'] }),
        { field: 'attribute', attribute_id: 'b', op: 'is_empty' },
        { field: 'attribute', attribute_id: 'c', op: 'is_not_empty' }
      ]
    });
    expect(toOldRule(filter)).toEqual(old);
    expect(fromOldRule({ family_ids: [] })).toEqual({ match: 'all', conditions: [] });
    expect(toOldRule({ match: 'any', conditions: [family] })).toEqual({
      family_ids: ['f', 'g'],
      conditions: []
    });
  });

  it('is left out when it cannot say the same', () => {
    const isEmpty = attribute({ op: 'is_empty' });
    expect(toOldRule({ match: 'any', conditions: [family, isEmpty] })).toBeNull();
    expect(toOldRule({ match: 'all', conditions: [family, family] })).toBeNull();
    for (const one of [
      { ...family, op: 'none_of' as const },
      attribute({ op: 'not_equals', value: 'x' }),
      attribute({ op: 'any_of', values: ['x'] }),
      attribute({ op: 'range', min: '1' })
    ]) {
      expect(toOldRule({ match: 'all', conditions: [one] })).toBeNull();
    }
  });
});

describe('the input of a rule', () => {
  const rule = {
    name: 'Rule',
    enabled: true,
    target: { attribute_id: 'a', locales: ['*'], channels: ['*'] },
    action: { kind: 'default', value: 'x' }
  };
  const accepts = (extra: object) => ruleInputSchema.safeParse({ ...rule, ...extra }).success;
  const filter = (...of: object[]) => ({ record_filter: { match: 'all', conditions: of } });

  it('takes either form, and both when they ask the same', () => {
    expect(accepts({})).toBe(false);
    expect(accepts({ family_ids: [] })).toBe(true);
    expect(accepts(filter(family))).toBe(true);
    expect(accepts({ ...filter(family), family_ids: ['f', 'g'], conditions: [] })).toBe(true);
    expect(accepts({ ...filter(family), family_ids: ['f'], conditions: [] })).toBe(false);
  });

  it('refuses other fields, and a locale or channel', () => {
    expect(accepts(filter({ field: 'status', op: 'any_of', values: ['draft'] }))).toBe(false);
    const isEmpty = attribute({ op: 'is_empty' });
    expect(accepts(filter(isEmpty))).toBe(true);
    expect(accepts(filter({ ...isEmpty, locale: 'en' }))).toBe(false);
    expect(accepts(filter({ ...isEmpty, channel: 'web' }))).toBe(false);
  });
});

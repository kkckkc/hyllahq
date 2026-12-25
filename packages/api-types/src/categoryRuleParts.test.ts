import { describe, expect, it } from 'vitest';
import { categoryRuleSchema } from './categoriesContract';
import { splitCriteria } from './categoryRuleParts';

const red = { attribute_id: 'colour', values: ['red'] };
const heavy = { attribute_id: 'weight', min: '5' };

describe('splitCriteria', () => {
  it('gives one part per criterion and keeps together what belongs together', () => {
    expect(
      splitCriteria({
        status: 'active',
        q: undefined,
        completeness_channel: 'web',
        completeness_locale: 'en',
        completeness_max: 99,
        signal_channel: 'shop',
        signal_kind: 'rating',
        signal_max: 3
      })
    ).toEqual([
      { status: 'active' },
      { completeness_channel: 'web', completeness_locale: 'en', completeness_max: 99 },
      { signal_channel: 'shop', signal_kind: 'rating', signal_max: 3 }
    ]);
  });

  it('gives each attribute its own part with the locale', () => {
    expect(splitCriteria({ locale: 'sv', attribute_filters: [red, heavy] })).toEqual([
      { locale: 'sv', attribute_filters: [red] },
      { locale: 'sv', attribute_filters: [heavy] }
    ]);
    expect(splitCriteria({})).toEqual([]);
  });
});

describe('categoryRuleSchema', () => {
  const accepts = (rule: object) =>
    categoryRuleSchema.safeParse({ entity_type_id: 'p', ...rule }).success;

  it('takes criteria that must all match, or a list of which any must', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ status: 'active', catalog: 'eu' })).toBe(true);
    expect(accepts({ any_of: [{ status: 'active' }, { status: 'draft' }] })).toBe(true);
    expect(accepts({ any_of: [{ locale: 'sv', attribute_filters: [red] }] })).toBe(true);
    expect(accepts({ applies_to: 'variants', q: 'sale' })).toBe(true);
  });

  it('refuses a mix of the two, and entries that are not one criterion', () => {
    expect(accepts({ status: 'active', any_of: [{ catalog: 'eu' }] })).toBe(false);
    expect(accepts({ any_of: [] })).toBe(false);
    expect(accepts({ any_of: [{}] })).toBe(false);
    expect(accepts({ any_of: [{ status: 'active', catalog: 'eu' }] })).toBe(false);
    expect(accepts({ any_of: [{ attribute_filters: [red, heavy] }] })).toBe(false);
    expect(accepts({ any_of: [{ category_ids: ['a'] }] })).toBe(false);
  });
});

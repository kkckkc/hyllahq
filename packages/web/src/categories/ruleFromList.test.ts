import { categoryRuleSchema } from '@hyllahq/api-types/categoriesContract';
import { describe, expect, it } from 'vitest';
import { ruleFromList } from './ruleFromList';

describe('ruleFromList', () => {
  it('takes over the filters of the list', () => {
    const filter = {
      q: 'jacket',
      status: 'active' as const,
      family_ids: ['f'],
      catalog: 'sweden',
      attribute_filters: [{ attribute_id: 'color', values: ['red'] }],
      completeness_channel: 'web',
      completeness_locale: 'en',
      completeness_max: 99
    };
    const { rule, leftOut } = ruleFromList({ entityTypeId: 'p', filter });
    expect(rule).toEqual({ entity_type_id: 'p', ...filter });
    expect(categoryRuleSchema.safeParse(rule).success).toBe(true);
    expect(leftOut).toBe(false);
  });

  it('leaves out categories and readiness, which a rule cannot hold, and says so', () => {
    const { rule, leftOut } = ruleFromList({
      entityTypeId: 'p',
      filter: {
        q: 'jacket',
        category_ids: ['c'],
        readiness: 'ready',
        readiness_channel: 'web',
        readiness_locale: 'en'
      }
    });
    expect(rule).toEqual({ entity_type_id: 'p', q: 'jacket' });
    expect(categoryRuleSchema.safeParse(rule).success).toBe(true);
    expect(leftOut).toBe(true);
    expect(ruleFromList({ entityTypeId: 'p', filter: { uncategorized_tree: 'master' } })).toEqual({
      rule: null,
      leftOut: true
    });
  });

  it('is no rule when nothing narrows the list', () => {
    const nothing = { rule: null, leftOut: false };
    expect(ruleFromList({ entityTypeId: 'p', filter: {} })).toEqual(nothing);
    // Scoring and sorting without a limit show something, but narrow nothing
    expect(
      ruleFromList({
        entityTypeId: 'p',
        filter: { completeness_channel: 'web', completeness_locale: 'en', signal_sort: 'asc' }
      })
    ).toEqual(nothing);
  });
});

import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';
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
    const { criteria, leftOut } = ruleFromList({ entityTypeId: 'p', filter });
    expect(criteria).toEqual({
      entity_type_id: 'p',
      record_filter: fromFlatFilter(filter).record_filter
    });
    expect(leftOut).toBe(false);
  });

  it('leaves out categories and readiness, which a category cannot ask about, and says so', () => {
    const { criteria, leftOut } = ruleFromList({
      entityTypeId: 'p',
      filter: {
        q: 'jacket',
        category_ids: ['c'],
        readiness: 'ready',
        readiness_channel: 'web',
        readiness_locale: 'en'
      }
    });
    expect(criteria).toEqual({
      entity_type_id: 'p',
      record_filter: { match: 'all', conditions: [{ field: 'text', text: 'jacket' }] }
    });
    expect(leftOut).toBe(true);
    expect(ruleFromList({ entityTypeId: 'p', filter: { uncategorized_tree: 'master' } })).toEqual({
      criteria: null,
      leftOut: true
    });
  });

  it('has no criteria when nothing narrows the list', () => {
    const nothing = { criteria: null, leftOut: false };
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

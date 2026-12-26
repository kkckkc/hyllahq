import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';
import { describe, expect, it } from 'vitest';
import { ruleFromList } from './ruleFromList';

const listed = (filter: EntitySearchFilterInput) =>
  ruleFromList({ entityTypeId: 'p', record_filter: fromFlatFilter(filter).record_filter });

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
    const { criteria, leftOut } = listed(filter);
    expect(criteria).toEqual({
      entity_type_id: 'p',
      record_filter: fromFlatFilter(filter).record_filter
    });
    expect(leftOut).toEqual([]);
  });

  it('leaves out categories and readiness, which a category cannot ask about, and says so', () => {
    const { criteria, leftOut } = listed({
      q: 'jacket',
      category_ids: ['c'],
      readiness: 'ready',
      readiness_channel: 'web',
      readiness_locale: 'en'
    });
    expect(criteria).toEqual({
      entity_type_id: 'p',
      record_filter: { match: 'all', conditions: [{ field: 'text', text: 'jacket' }] }
    });
    expect(leftOut.map(one => one.field)).toEqual(['category', 'readiness']);
    expect(listed({ uncategorized_tree: 'master' })).toEqual({
      criteria: null,
      leftOut: [{ field: 'uncategorized', tree: 'master' }]
    });
  });

  it('keeps that any condition will do', () => {
    const text = { field: 'text', text: 'jacket' } as const;
    const empty = { field: 'attribute', attribute_id: 'color', op: 'is_empty' } as const;
    const record_filter = { match: 'any' as const, conditions: [text, empty] };
    expect(ruleFromList({ entityTypeId: 'p', record_filter }).criteria?.record_filter).toEqual(
      record_filter
    );
  });

  it('has no criteria when nothing narrows the list', () => {
    const nothing = { criteria: null, leftOut: [] };
    expect(listed({})).toEqual(nothing);
    // Scoring and sorting without a limit show something, but narrow nothing
    expect(
      listed({ completeness_channel: 'web', completeness_locale: 'en', signal_sort: 'asc' })
    ).toEqual(nothing);
  });
});

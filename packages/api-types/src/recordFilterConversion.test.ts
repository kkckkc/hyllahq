import { describe, expect, it } from 'vitest';
import type { EntitySearchFilterInput } from './entitiesContract';
import type { Condition, RecordFilter } from './recordFilter';
import {
  formsAgree,
  fromFlatFilter,
  inBothForms,
  inNewReleaseForm,
  toFlatAlternatives,
  toFlatFilter,
  viewFormsAgree
} from './recordFilterConversion';

const colour = { attribute_id: 'colour', values: ['red'] };
const about = { field: 'attribute', attribute_id: 'colour' } as const;
const all = (...conditions: Condition[]): RecordFilter => ({ match: 'all', conditions });

describe('filters from before there were conditions', () => {
  it('come back the same', () => {
    const flat: EntitySearchFilterInput[] = [
      {},
      { status: 'active', family_ids: ['a', 'b'], catalog: 'eu', q: 'sale', channel: 'web' },
      { category_ids: ['c'], uncategorized_tree: 'main', identifier_system: 'gtin' },
      { locale: 'sv', attribute_filters: [colour, { attribute_id: 'weight', min: '5' }] },
      { outdated_locale: 'sv', signal_sort: 'asc', signal_channel: 'web', signal_kind: 'rating' },
      { completeness_channel: 'web', completeness_locale: '', completeness_max: 99 },
      { readiness: 'ready', readiness_channel: 'web', readiness_locale: 'en' },
      {
        signal_channel: 'web',
        signal_kind: 'listing_status',
        signal_locale: '',
        signal_statuses: ['suppressed']
      }
    ];
    for (const one of flat) expect(toFlatFilter(fromFlatFilter(one))).toEqual(one);
  });

  it('read attributes in the locale and channel of the whole filter', () => {
    const { record_filter, list_options } = fromFlatFilter({
      locale: 'sv',
      channel: 'web',
      attribute_filters: [colour]
    });
    expect(record_filter.conditions).toContainEqual({
      ...about,
      op: 'any_of',
      values: ['red'],
      locale: 'sv',
      channel: 'web'
    });
    expect(list_options).toEqual({ locale: 'sv' });
  });

  it('ask nothing by what narrowed nothing', () => {
    const none = fromFlatFilter({
      locale: 'sv',
      q: '',
      completeness_channel: 'web',
      completeness_locale: 'sv',
      readiness: 'ready',
      signal_channel: 'web',
      signal_kind: 'rating'
    });
    expect(none.record_filter).toEqual(all());
  });

  it('keep the listed values that are within the bounds, as both had to hold for one', () => {
    const values = (filter: object) =>
      fromFlatFilter({ attribute_filters: [{ attribute_id: 'colour', ...filter }] }).record_filter
        .conditions;
    expect(values({ values: ['a', 'c'], min: 'b' })).toEqual([
      { ...about, op: 'any_of', values: ['c'] }
    ]);
    // A listed value has no number, so a numeric bound left none
    expect(values({ values: ['4'], min: '3' })).toEqual([{ ...about, op: 'any_of', values: [] }]);
  });

  it('match any where one of several was enough', () => {
    const { record_filter } = fromFlatFilter({ any_of: [{ status: 'draft' }, { q: 'sale' }] });
    expect(record_filter).toEqual({
      match: 'any',
      conditions: [
        { field: 'status', op: 'any_of', values: ['draft'] },
        { field: 'text', text: 'sale' }
      ]
    });
    expect(toFlatAlternatives(record_filter.conditions)).toEqual([
      { status: 'draft' },
      { q: 'sale' }
    ]);
    // One that narrowed nothing let every record in
    const every = fromFlatFilter({ any_of: [{ status: 'draft' }, { locale: 'sv' }] });
    expect(every.record_filter.conditions).toEqual([]);
  });
});

describe('the old form of conditions', () => {
  it('is missing when it cannot say the same', () => {
    const conditions: Condition[][] = [
      [{ field: 'status', op: 'any_of', values: ['draft', 'active'] }],
      [{ field: 'status', op: 'none_of', values: ['draft'] }],
      [{ field: 'identifier', op: 'is_empty', system: 'gtin' }],
      [{ ...about, op: 'is_empty' }],
      [{ ...about, op: 'not_equals', value: 'x' }],
      [{ ...about, op: 'contains', text: 'merino' }],
      [{ ...about, op: 'at_most', count: 2 }],
      [{ ...about, op: 'any_of', values: ['x'], channel: 'web' }],
      [
        { ...about, op: 'any_of', values: ['x'], locale: 'sv' },
        { ...about, op: 'any_of', values: ['y'], locale: 'en' }
      ],
      [
        { field: 'text', text: 'one' },
        { field: 'text', text: 'two' }
      ]
    ];
    for (const one of conditions) {
      expect(inBothForms({ record_filter: all(...one) }), JSON.stringify(one)).toEqual({
        record_filter: all(...one)
      });
    }
    const two: RecordFilter = {
      match: 'any',
      conditions: [
        { field: 'text', text: 'one' },
        { field: 'outdated', locale: 'sv' }
      ]
    };
    expect(toFlatFilter({ record_filter: two })).toBeNull();
  });
});

describe('criteria given in both forms', () => {
  const drafts = all({ field: 'status', op: 'any_of', values: ['draft'] });

  it('must ask the same, as when a response is sent back', () => {
    const agree = formsAgree();
    expect(agree({ filter: { status: 'draft' }, record_filter: drafts })).toBe(true);
    expect(agree({ filter: { status: 'active' }, record_filter: drafts })).toBe(false);
    expect(agree({ filter: { status: 'draft' } })).toBe(true);
    expect(agree({ record_filter: drafts })).toBe(true);
    const view = { query: { status: 'draft', locale: 'sv' }, record_filter: drafts } as const;
    expect(viewFormsAgree({ ...view, list_options: { locale: 'sv' } })).toBe(true);
    expect(viewFormsAgree({ ...view, list_options: { locale: 'en' } })).toBe(false);
  });

  it('can leave out where a release scores, as that is its own channel and locale', () => {
    expect(inNewReleaseForm({ filter: { completeness_min: 100 } })).toEqual({
      record_filter: all({ field: 'completeness', channel: '', locale: '', min: 100 })
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  flattenCategories,
  fromBaseAmount,
  parseAttributeFilters,
  toBaseAmount,
  withAttributeFilter
} from './facetFilters';

describe('attribute filters in the list URL', () => {
  it('keeps what is a filter and drops the rest', () => {
    expect(
      parseAttributeFilters([{ attribute_id: 'a', min: 2 }, { attribute_id: 'b' }, 'c'])
    ).toEqual([{ attribute_id: 'a', min: '2' }]);
    expect(parseAttributeFilters('a')).toEqual([]);
  });

  it('replaces the filter of one attribute and removes an empty one', () => {
    const filters = [{ attribute_id: 'a', values: ['x'] }];
    expect(withAttributeFilter(filters, 'b', { min: '1', max: '' })).toEqual([
      ...filters,
      { attribute_id: 'b', min: '1' }
    ]);
    expect(withAttributeFilter(filters, 'a', { values: [] })).toBeUndefined();
  });

  it('compares measurements in the base unit', () => {
    const grams = { family: 'weight', unit: 'g' } as const;
    expect(toBaseAmount('500', grams)).toBe('0.5');
    expect(fromBaseAmount('0.5', grams)).toBe('500');
    expect(toBaseAmount('', grams)).toBe('');
    expect(toBaseAmount('2026-01-01', undefined)).toBe('2026-01-01');
  });
});

describe('the category facet', () => {
  it('lists categories depth first', () => {
    const category = (id: string, parent_id: string | null, sort_order = 0) => ({
      id,
      parent_id,
      label: id,
      sort_order
    });
    expect(
      flattenCategories([category('b', null, 1), category('a1', 'a'), category('a', null)]).map(
        ({ category: { id }, depth }) => [id, depth]
      )
    ).toEqual([
      ['a', 0],
      ['a1', 1],
      ['b', 0]
    ]);
  });
});

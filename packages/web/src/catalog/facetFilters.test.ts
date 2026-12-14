import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { facetAttributesOf } from './FacetPanel';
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

describe('facetAttributesOf', () => {
  const attribute = (
    id: string,
    type: string,
    group_ids: string[],
    overrides: Partial<Attribute> = {}
  ) =>
    ({
      id,
      code: id,
      label: id,
      type,
      config: {},
      group_ids,
      scope: { kind: 'global' },
      archived: false,
      ...overrides
    }) as unknown as Attribute;

  const entityType = { id: 'type-product', base_group_ids: ['group-base'] };
  const families = [
    { id: 'family-clothing', group_ids: ['group-apparel'] },
    { id: 'family-furniture', group_ids: ['group-dimensions'] }
  ];

  it('only includes filterable attributes belonging to groups in use by the entity type or its families', () => {
    const baseAttr = attribute('launch_date', 'date', ['group-base']);
    const apparelAttr = attribute('color', 'select', ['group-apparel']);
    const dimAttr = attribute('width', 'measurement', ['group-dimensions']);
    const unusedAttr = attribute('voltage', 'select', ['group-specs']);
    const unfilterableAttr = attribute('description', 'rich_text', ['group-base']);
    const archivedAttr = attribute('old_color', 'select', ['group-apparel'], { archived: true });

    const result = facetAttributesOf(
      [baseAttr, apparelAttr, dimAttr, unusedAttr, unfilterableAttr, archivedAttr],
      entityType,
      families
    );

    expect(result.map(a => a.id)).toEqual(['launch_date', 'color', 'width']);
  });

  it('narrows to the selected family groups when familyId is given', () => {
    const baseAttr = attribute('launch_date', 'date', ['group-base']);
    const apparelAttr = attribute('color', 'select', ['group-apparel']);
    const dimAttr = attribute('width', 'measurement', ['group-dimensions']);

    const result = facetAttributesOf(
      [baseAttr, apparelAttr, dimAttr],
      entityType,
      families,
      'family-clothing'
    );

    expect(result.map(a => a.id)).toEqual(['launch_date', 'color']);
  });

  it('ignores attributes scoped to another entity type', () => {
    const otherTypeAttr = attribute('brand_story', 'select', ['group-base'], {
      scope: { kind: 'entity_type', id: 'type-brand' }
    });
    const ownTypeAttr = attribute('product_grade', 'select', ['group-base'], {
      scope: { kind: 'entity_type', id: 'type-product' }
    });

    const result = facetAttributesOf([otherTypeAttr, ownTypeAttr], entityType, families);

    expect(result.map(a => a.id)).toEqual(['product_grade']);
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

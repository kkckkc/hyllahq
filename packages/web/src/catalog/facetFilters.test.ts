import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { facetAttributesOf } from './FacetPanel';
import {
  categoryPathIds,
  flattenCategories,
  fromBaseAmount,
  parseAttributeFilters,
  parseIdList,
  shownBuiltInFacets,
  shownFacetAttributes,
  toBaseAmount,
  visibleCategories,
  withAttributeFilter
} from './facetFilters';

describe('id lists in the list URL', () => {
  it('reads a list, and a single id of an older link, and drops the rest', () => {
    expect(parseIdList(['a', '', 3, 'b'])).toEqual(['a', 'b']);
    expect(parseIdList('a')).toEqual(['a']);
    expect(parseIdList(undefined)).toEqual([]);
  });
});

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

describe('shownBuiltInFacets', () => {
  const family = { id: 'family', selected: false } as const;
  const category = { id: 'category', selected: false } as const;

  it('leaves out the hidden ones', () => {
    expect(shownBuiltInFacets([family, category], [])).toEqual([family, category]);
    expect(shownBuiltInFacets([family, category], ['category'])).toEqual([family]);
  });

  it('shows a hidden one while it narrows the list', () => {
    const narrowing = { ...category, selected: true };
    expect(shownBuiltInFacets([family, narrowing], ['category'])).toEqual([family, narrowing]);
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

  const entityType = {
    id: 'type-product',
    base_group_ids: ['group-base'],
    hidden_attribute_ids: []
  };
  const families = [
    { id: 'family-clothing', group_ids: ['group-apparel'], hidden_attribute_ids: [] },
    { id: 'family-furniture', group_ids: ['group-dimensions'], hidden_attribute_ids: [] }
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
    expect(
      facetAttributesOf(
        [baseAttr, apparelAttr],
        { ...entityType, hidden_attribute_ids: ['color'] },
        families
      )
    ).toEqual([baseAttr]);
  });

  it('narrows to the groups of the selected families when familyIds are given', () => {
    const baseAttr = attribute('launch_date', 'date', ['group-base']);
    const apparelAttr = attribute('color', 'select', ['group-apparel']);
    const dimAttr = attribute('width', 'measurement', ['group-dimensions']);
    const all = [baseAttr, apparelAttr, dimAttr];

    expect(
      facetAttributesOf(all, entityType, families, ['family-clothing']).map(a => a.id)
    ).toEqual(['launch_date', 'color']);
    expect(
      facetAttributesOf(all, entityType, families, ['family-clothing', 'family-furniture']).map(
        a => a.id
      )
    ).toEqual(['launch_date', 'color', 'width']);
  });

  it('leaves out what every family concerned hides', () => {
    const baseAttr = attribute('launch_date', 'date', ['group-base']);
    const hiding = (...ids: string[]) =>
      families.map(family =>
        ids.includes(family.id) ? { ...family, hidden_attribute_ids: ['launch_date'] } : family
      );
    const one = hiding('family-clothing');
    expect(facetAttributesOf([baseAttr], entityType, one)).toEqual([baseAttr]);
    expect(facetAttributesOf([baseAttr], entityType, one, ['family-furniture'])).toEqual([
      baseAttr
    ]);
    expect(facetAttributesOf([baseAttr], entityType, one, ['family-clothing'])).toEqual([]);
    expect(
      facetAttributesOf([baseAttr], entityType, hiding('family-clothing', 'family-furniture'))
    ).toEqual([]);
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

describe('the facets shown', () => {
  it('are the ones added and the ones a filter narrows by', () => {
    const candidates = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(shownFacetAttributes(candidates, ['c'], [{ attribute_id: 'a', values: ['x'] }])).toEqual(
      [{ id: 'a' }, { id: 'c' }]
    );
    expect(shownFacetAttributes(candidates, [], [])).toEqual([]);
  });
});

describe('category trees', () => {
  const category = (id: string, parent_id: string | null) => ({
    id,
    parent_id,
    label: id,
    sort_order: 0
  });
  const tree = [category('a', null), category('b', 'a'), category('c', 'b'), category('d', null)];

  it('names the way from a category up to its root', () => {
    expect(categoryPathIds(tree, 'c')).toEqual(['c', 'b', 'a']);
    expect(categoryPathIds(tree, 'missing')).toEqual([]);
    expect(categoryPathIds(tree, undefined)).toEqual([]);
  });

  it('lists the roots and what is open below them', () => {
    const ids = (open: string[]) =>
      visibleCategories(tree, new Set(open)).map(({ category }) => category.id);
    expect(ids([])).toEqual(['a', 'd']);
    expect(ids(['a'])).toEqual(['a', 'b', 'd']);
    // Open only below a closed category stays hidden
    expect(ids(['b'])).toEqual(['a', 'd']);
    expect(ids(['a', 'b'])).toEqual(['a', 'b', 'c', 'd']);
  });
});

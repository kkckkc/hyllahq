import { describe, expect, it } from 'vitest';
import { feedItem } from '../../deliveries/googleFeed';
import {
  type ResolverData,
  resolveCategory,
  resolveNavigation,
  type SourceCategory
} from './resolveCategory';

const source = (
  id: string,
  parentId: string | null,
  treeCode = 'master',
  master = treeCode === 'master'
): [string, SourceCategory] => [id, { id, parentId, treeCode, master, code: id }];

const data = (partial: Partial<ResolverData> = {}): ResolverData => ({
  categories: new Map([
    source('clothes', null),
    source('jackets', 'clothes'),
    source('rain', 'jackets'),
    source('shop', null, 'aaa_web')
  ]),
  mappings: new Map([
    ['clothes', 'g-clothes'],
    ['shop', 'g-shop']
  ]),
  overrides: new Map(),
  placements: new Map([['product', ['shop', 'rain']]]),
  ...partial
});

describe('resolveCategory', () => {
  it('takes the mapping of the nearest mapped ancestor, the master tree first', () => {
    expect(resolveCategory(data(), ['product'])).toEqual({
      categoryId: 'g-clothes',
      origin: 'mapping',
      fromId: 'clothes'
    });
  });

  it('uses the categories of a parent for a variant without its own', () => {
    expect(resolveCategory(data(), ['variant', 'product'])?.categoryId).toBe('g-clothes');
  });

  it('prefers a category set on the record, then on a parent, over any mapping', () => {
    const overrides = new Map([['product', 'g-set']]);
    expect(resolveCategory(data({ overrides }), ['product'])?.origin).toBe('record');
    expect(resolveCategory(data({ overrides }), ['variant', 'product'])).toEqual({
      categoryId: 'g-set',
      origin: 'parent',
      fromId: null
    });
  });

  it('finds nothing for a record whose categories are not mapped', () => {
    expect(resolveCategory(data({ mappings: new Map() }), ['product'])).toBeNull();
  });
});

describe('resolveNavigation', () => {
  const navigation = {
    ...data({ placements: new Map([['product', ['shop', 'rain']]]) }),
    treeCode: 'aaa_web',
    mappings: new Map([
      ['clothes', ['everything']],
      ['jackets', ['men', 'women']]
    ])
  };

  it('joins the places of the record with all those of the nearest mapped ancestor', () => {
    expect(resolveNavigation(navigation, ['product'])).toEqual(['shop', 'men', 'women']);
  });

  it('takes the places of a parent only for a variant that has none', () => {
    expect(resolveNavigation(navigation, ['variant', 'product'])).toHaveLength(3);
    const placements = new Map([...navigation.placements, ['variant', ['clothes']]]);
    expect(resolveNavigation({ ...navigation, placements }, ['variant', 'product'])).toEqual([
      'everything'
    ]);
  });

  it('finds nothing without a mapping or placement', () => {
    const placements = new Map([['product', ['rain']]]);
    expect(
      resolveNavigation({ ...navigation, placements, mappings: new Map() }, ['product'])
    ).toEqual([]);
  });
});

describe('the Google feed', () => {
  const entity = {
    entity_id: '1',
    level: 0,
    values: {},
    category: { tree_code: 'google', source: 'google' as const, external_id: '5598', path: [] }
  };

  it('fills in the Google category, which an exported value overrides', () => {
    expect(feedItem(entity, null)['google_product_category']).toBe('5598');
    const own = { ...entity, values: { google_product_category: '1' } };
    expect(feedItem(own, null)['google_product_category']).toBe('1');
    const amazon = { ...entity, category: { ...entity.category, source: 'amazon' as const } };
    expect(feedItem(amazon, null)['google_product_category']).toBeUndefined();
  });
});

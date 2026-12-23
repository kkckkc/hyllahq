import { describe, expect, it } from 'vitest';
import {
  ancestorIds,
  countsByCategory,
  flattenTree,
  pickTree,
  searchTree,
  subtreeIds
} from './categoryTreeDraft';

const list = [
  { id: 'a', parent_id: null },
  { id: 'c', parent_id: 'b' },
  { id: 'b', parent_id: 'a' },
  { id: 'd', parent_id: null },
  { id: 'e', parent_id: 'a' }
];

describe('flattenTree', () => {
  it('puts children after their parent with a depth', () => {
    expect(flattenTree(list).map(row => `${row.category.id}${row.depth}`)).toEqual([
      'a0',
      'b1',
      'c2',
      'e1',
      'd0'
    ]);
  });

  it('shows a category with a missing parent at the root', () => {
    expect(flattenTree([{ id: 'x', parent_id: 'gone' }]).map(row => row.depth)).toEqual([0]);
  });
});

describe('countsByCategory', () => {
  it('adds up the records of every entity type', () => {
    const totals = countsByCategory([
      { category_id: 'a', count: 3 },
      { category_id: 'b', count: 1 },
      { category_id: 'a', count: 2 }
    ]);
    expect([...totals]).toEqual([
      ['a', 5],
      ['b', 1]
    ]);
  });
});

describe('subtreeIds', () => {
  it('contains the category and all descendants', () => {
    expect([...subtreeIds(list, 'a')].sort()).toEqual(['a', 'b', 'c', 'e']);
    expect([...subtreeIds(list, 'd')]).toEqual(['d']);
  });
});

describe('pickTree', () => {
  const trees = [
    { code: 'google', kind: 'channel' },
    { code: 'main', kind: 'master' }
  ];

  it('prefers the one asked for, then the master, then the first', () => {
    expect(pickTree(trees, 'google')?.code).toBe('google');
    expect(pickTree(trees, 'gone')?.code).toBe('main');
    expect(pickTree(trees)?.code).toBe('main');
    expect(pickTree([trees[0] as (typeof trees)[0]])?.code).toBe('google');
    expect(pickTree([])).toBeNull();
  });
});

describe('ancestorIds', () => {
  const categories = [
    { id: 'a', parent_id: null },
    { id: 'b', parent_id: 'a' },
    { id: 'c', parent_id: 'b' }
  ];

  it('lists the parents nearest first', () => {
    expect(ancestorIds(categories, 'c')).toEqual(['b', 'a']);
    expect(ancestorIds(categories, 'a')).toEqual([]);
    expect(ancestorIds(categories, 'missing')).toEqual([]);
  });
});

describe('searchTree', () => {
  const socks = { id: 'c', path: ['Apparel', 'Feet', 'Socks'], path_ids: ['a', 'b', 'c'] };
  const shoes = { id: 'd', path: ['Apparel', 'Feet', 'Shoes'], path_ids: ['a', 'b', 'd'] };
  const feet = { id: 'b', path: ['Apparel', 'Feet'], path_ids: ['a', 'b'] };
  const rows = (found: Parameters<typeof searchTree>[0]) =>
    searchTree(found).map(({ category, depth }) => [category.label, depth, category.match]);

  it('shows the categories above the matches once', () => {
    expect(rows([socks, shoes])).toEqual([
      ['Apparel', 0, false],
      ['Feet', 1, false],
      ['Socks', 2, true],
      ['Shoes', 2, true]
    ]);
  });

  it('marks a match that is above another match', () => {
    const expected = [
      ['Apparel', 0, false],
      ['Feet', 1, true],
      ['Socks', 2, true]
    ];
    expect(rows([feet, socks])).toEqual(expected);
    expect(rows([socks, feet])).toEqual(expected);
  });

  it('is empty without matches', () => {
    expect(rows([])).toEqual([]);
  });
});

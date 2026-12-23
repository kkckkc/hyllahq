import { describe, expect, it } from 'vitest';
import {
  ancestorIds,
  applyMove,
  countsByCategory,
  dropTarget,
  flattenTree,
  keyboardTarget,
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

describe('moving a category', () => {
  // a (b, c (d)), e; all with the same order, as categories made through the API have
  const tree = [
    { id: 'a', parent_id: null, sort_order: 0 },
    { id: 'b', parent_id: 'a', sort_order: 0 },
    { id: 'c', parent_id: 'a', sort_order: 0 },
    { id: 'd', parent_id: 'c', sort_order: 0 },
    { id: 'e', parent_id: null, sort_order: 0 }
  ];

  it('finds where a category is dropped', () => {
    expect(dropTarget(tree, 'c', 'b', 'before')).toEqual({ parent_id: 'a', position: 0 });
    expect(dropTarget(tree, 'b', 'c', 'after')).toEqual({ parent_id: 'a', position: 1 });
    expect(dropTarget(tree, 'e', 'a', 'inside')).toEqual({ parent_id: 'a', position: 2 });
    expect(dropTarget(tree, 'e', 'a', 'first')).toEqual({ parent_id: 'a', position: 0 });
    expect(dropTarget(tree, 'd', 'e', 'after')).toEqual({ parent_id: null, position: 2 });
  });

  it('refuses a drop on itself, below itself or where it is', () => {
    expect(dropTarget(tree, 'a', 'a', 'inside')).toBeNull();
    expect(dropTarget(tree, 'a', 'd', 'before')).toBeNull();
    expect(dropTarget(tree, 'b', 'c', 'before')).toBeNull();
    expect(dropTarget(tree, 'c', 'a', 'inside')).toBeNull();
  });

  it('follows the arrow keys, stopping at the edges', () => {
    expect(keyboardTarget(tree, 'c', 'ArrowUp')).toEqual({ parent_id: 'a', position: 0 });
    expect(keyboardTarget(tree, 'b', 'ArrowDown')).toEqual({ parent_id: 'a', position: 1 });
    expect(keyboardTarget(tree, 'c', 'ArrowRight')).toEqual({ parent_id: 'b', position: 0 });
    expect(keyboardTarget(tree, 'd', 'ArrowLeft')).toEqual({ parent_id: 'a', position: 2 });
    expect(keyboardTarget(tree, 'b', 'ArrowUp')).toBeNull();
    expect(keyboardTarget(tree, 'c', 'ArrowDown')).toBeNull();
    expect(keyboardTarget(tree, 'b', 'ArrowRight')).toBeNull();
    expect(keyboardTarget(tree, 'a', 'ArrowLeft')).toBeNull();
  });

  it('moves the category and numbers its new siblings', () => {
    const moved = applyMove(tree, 'e', { parent_id: 'a', position: 1 });
    expect(flattenTree(moved).map(row => row.category.id)).toEqual(['a', 'b', 'e', 'c', 'd']);
    expect(moved.filter(item => item.parent_id === 'a').map(item => item.sort_order)).toEqual([
      0, 1, 2
    ]);
  });
});

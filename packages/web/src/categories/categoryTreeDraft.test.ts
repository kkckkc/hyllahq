import { describe, expect, it } from 'vitest';
import { ancestorIds, flattenTree, pickTree, subtreeIds } from './categoryTreeDraft';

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

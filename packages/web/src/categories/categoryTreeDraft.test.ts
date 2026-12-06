import { describe, expect, it } from 'vitest';
import { flattenTree, subtreeIds } from './categoryTreeDraft';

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

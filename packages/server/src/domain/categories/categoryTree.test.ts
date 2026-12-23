import { describe, expect, it } from 'vitest';
import { categoryPaths, leafIds, placeAmong, wouldCreateCycle } from './categoryTree';

const tree = [
  { id: 'a', parent_id: null },
  { id: 'b', parent_id: 'a' },
  { id: 'c', parent_id: 'b' },
  { id: 'd', parent_id: null }
];

describe('wouldCreateCycle', () => {
  it('allows moving to the root', () => {
    expect(wouldCreateCycle(tree, 'c', null)).toBe(false);
  });

  it('allows moving under an unrelated category', () => {
    expect(wouldCreateCycle(tree, 'b', 'd')).toBe(false);
  });

  it('rejects moving under itself', () => {
    expect(wouldCreateCycle(tree, 'a', 'a')).toBe(true);
  });

  it('rejects moving under a descendant', () => {
    expect(wouldCreateCycle(tree, 'a', 'c')).toBe(true);
  });

  it('stops on an already corrupt tree', () => {
    const corrupt = [
      { id: 'x', parent_id: 'y' },
      { id: 'y', parent_id: 'x' },
      { id: 'z', parent_id: null }
    ];
    expect(wouldCreateCycle(corrupt, 'z', 'x')).toBe(true);
  });
});

describe('categoryPaths', () => {
  it('gives the labels from the root down', () => {
    const paths = categoryPaths(tree.map(node => ({ ...node, label: node.id.toUpperCase() })));
    expect(paths.get('c')).toEqual(['A', 'B', 'C']);
    expect(paths.get('d')).toEqual(['D']);
  });

  it('ends a path at a cycle', () => {
    const paths = categoryPaths([
      { id: 'x', parent_id: 'y', label: 'X' },
      { id: 'y', parent_id: 'x', label: 'Y' }
    ]);
    expect(paths.get('x')).toEqual(['Y', 'X']);
  });
});

describe('leafIds', () => {
  it('leaves out categories with children', () => {
    expect([...leafIds(tree)].sort()).toEqual(['c', 'd']);
  });
});

describe('placeAmong', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id }));
  const place = (moved: { id: string }, position: number) =>
    placeAmong([a!, b!, c!], moved, position).map(item => item.id);

  it('counts the position without the moved category', () => {
    expect(place(a!, 1)).toEqual(['b', 'a', 'c']);
    expect(place(c!, 0)).toEqual(['c', 'a', 'b']);
    expect(place(b!, 1)).toEqual(['a', 'b', 'c']);
  });

  it('adds one from elsewhere, last when past the end', () => {
    expect(place({ id: 'x' }, 1)).toEqual(['a', 'x', 'b', 'c']);
    expect(place({ id: 'x' }, 99)).toEqual(['a', 'b', 'c', 'x']);
  });
});

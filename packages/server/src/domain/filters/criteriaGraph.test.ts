import { describe, expect, it } from 'vitest';
import { dependencyOrder } from './criteriaGraph';

const graph = (asks: Record<string, string[]>) => dependencyOrder(new Map(Object.entries(asks)));

describe('dependencyOrder', () => {
  it('puts each after what it asks for, and ignores what depends on nothing', () => {
    expect(graph({ a: ['b', 'by hand'], b: ['c'], c: [], d: ['c'] })).toEqual({
      order: ['c', 'b', 'a', 'd'],
      cycle: null
    });
  });

  it('finds what asks for itself, directly or through others', () => {
    expect(graph({ a: ['a'] }).cycle).toEqual(['a']);
    expect(graph({ x: ['a'], a: ['b'], b: ['c'], c: ['a'] })).toEqual({
      order: ['c', 'b', 'a', 'x'],
      cycle: ['a', 'b', 'c']
    });
  });
});

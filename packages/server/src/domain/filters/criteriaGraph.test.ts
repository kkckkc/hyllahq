import { describe, expect, it } from 'vitest';
import { defaultsLookedAt, dependencyOrder } from './criteriaGraph';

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

describe('defaultsLookedAt', () => {
  const rules = [
    {
      entity_type_id: 'product',
      definition: {
        catalogs: ['germany', 'norway'],
        actions: [{ kind: 'default' as const, attribute_id: 'terms', value: 'x' }]
      }
    }
  ];
  const channels = new Map([
    ['de', 'germany'],
    ['web', null]
  ]);
  const looked = (condition: object, type = 'product') =>
    defaultsLookedAt(
      type,
      { match: 'all', conditions: [condition] } as Parameters<typeof defaultsLookedAt>[1],
      rules as unknown as Parameters<typeof defaultsLookedAt>[2],
      channels
    );
  const terms = { field: 'attribute', attribute_id: 'terms', op: 'is_empty' };

  it('finds the catalogs whose defaults a condition can see', () => {
    expect(looked(terms)).toEqual(['germany', 'norway']);
    expect(looked({ ...terms, channel: 'de' })).toEqual(['germany']);
    expect(looked({ field: 'completeness', channel: 'de', max: 99 })).toEqual(['germany']);
    expect(looked({ field: 'text', value: 'x' })).toEqual(['germany', 'norway']);
  });

  it('leaves out other attributes, channels and types', () => {
    expect(looked({ ...terms, attribute_id: 'brand' })).toEqual([]);
    expect(looked({ ...terms, channel: 'web' })).toEqual([]);
    expect(looked({ field: 'family', op: 'any_of', values: ['a'] })).toEqual([]);
    expect(looked(terms, 'brand')).toEqual([]);
  });
});

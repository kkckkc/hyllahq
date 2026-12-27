import { describe, expect, it } from 'vitest';
import { canMap, lookedUp, pairKey } from './ruleMap';

describe('tables of rules', () => {
  it('look up texts whatever their case and the spaces around them', () => {
    expect(pairKey(' Cotton ')).toBe(pairKey('cotton'));
    expect(pairKey('A\u030a')).toBe(pairKey('\u00e5'));
    expect(pairKey(false)).toBe('false');
    expect(pairKey(0)).toBe('0');
  });

  it('look up each option, and no empty value', () => {
    expect(lookedUp(['a', 'b'])).toEqual(['a', 'b']);
    expect(lookedUp(false)).toEqual([false]);
    expect([undefined, null, ' ', []].map(lookedUp)).toEqual([[], [], [], []]);
  });

  it('turn a multi-select into another only', () => {
    expect(canMap('multi_select', 'multi_select')).toBe(true);
    expect(canMap('multi_select', 'text')).toBe(false);
    expect(canMap('select', 'price')).toBe(true);
    expect(canMap('price', 'text')).toBe(false);
    expect(canMap('text', 'entity_reference')).toBe(false);
  });
});

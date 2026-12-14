import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { displayValue, roleAtLevel } from './levelAttributes';

const attribute = (id: string, overridable = false) =>
  ({ id, overridable }) as unknown as Attribute;

const levels = [
  { axes: ['colour'], attributes: ['colour_note'] },
  { axes: ['size'], attributes: ['ean'] }
];

describe('roleAtLevel', () => {
  it('edits everything outside a variant tree', () => {
    expect(roleAtLevel(attribute('anything'), undefined, 0)).toBe('edit');
  });

  it('edits what the level owns, and hides what a level below owns', () => {
    expect(roleAtLevel(attribute('description'), levels, 0)).toBe('edit');
    expect(roleAtLevel(attribute('colour_note'), levels, 1)).toBe('edit');
    expect(roleAtLevel(attribute('ean'), levels, 1)).toBe('hidden');
    expect(roleAtLevel(attribute('colour'), levels, 0)).toBe('hidden');
  });

  it('lists inherited attributes unless they may be overridden', () => {
    expect(roleAtLevel(attribute('description'), levels, 2)).toBe('inherited');
    expect(roleAtLevel(attribute('description', true), levels, 2)).toBe('edit');
    expect(roleAtLevel(attribute('colour_note', true), levels, 2)).toBe('edit');
  });

  it('never overrides an axis', () => {
    expect(roleAtLevel(attribute('colour', true), levels, 2)).toBe('inherited');
  });
});

describe('displayValue', () => {
  it('writes values as a line of text', () => {
    expect(displayValue('Red')).toBe('Red');
    expect(displayValue(12)).toBe('12');
    expect(displayValue(true)).toBe('Yes');
    expect(displayValue(['a', 'b'])).toBe('a, b');
    expect(displayValue({ amount: 20000, unit: 'mm' })).toBe('20,000 mm');
    expect(displayValue(undefined)).toBe('');
  });
});

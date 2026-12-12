import { describe, expect, it } from 'vitest';
import { itemScope, itemsFromEdits, reviewState } from './changeFormat';

describe('itemScope', () => {
  it('names the locale and channel a value is scoped by', () => {
    expect(itemScope({ locale: '*', channel: '*' })).toBeNull();
    expect(itemScope({ locale: 'en', channel: '*' })).toBe('en');
    expect(itemScope({ locale: 'en', channel: 'web' })).toBe('en · web');
  });
});

describe('itemsFromEdits', () => {
  it('turns a cleared value into a removal', () => {
    expect(
      itemsFromEdits([
        { attributeId: 'a', locale: '*', channel: '*', change: { action: 'set', value: 'x' } },
        { attributeId: 'b', locale: 'en', channel: '*', change: { action: 'clear' } }
      ])
    ).toEqual([
      { attribute_id: 'a', locale: '*', channel: '*', value: 'x' },
      { attribute_id: 'b', locale: 'en', channel: '*', value: null }
    ]);
  });
});

describe('reviewState', () => {
  it('counts the values that changed since, and the ones that would be refused', () => {
    const item = (stale: boolean, error: string | null) => ({
      stale,
      error,
      attribute_id: 'a',
      locale: '*',
      channel: '*',
      value: 1,
      base_value: null,
      current_value: null,
      attribute: { id: 'a', code: 'a', label: 'A' }
    });
    expect(reviewState({})).toEqual({ stale: 0, refused: 0 });
    expect(reviewState({ items: [item(true, null), item(false, 'No'), item(true, 'No')] })).toEqual(
      { stale: 2, refused: 2 }
    );
  });
});

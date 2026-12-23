import { describe, expect, it } from 'vitest';
import { itemScope, itemsFromEdits, reviewState } from './changeFormat';

describe('itemScope', () => {
  it('names the locale and the catalog or channel a value is scoped by', () => {
    expect(itemScope({ locale: '*', catalog: '*', channel: '*' })).toBeNull();
    expect(itemScope({ locale: 'en', catalog: '*', channel: '*' })).toBe('en');
    expect(itemScope({ locale: 'en', catalog: '*', channel: 'web' })).toBe('en · web');
    expect(itemScope({ locale: 'en', catalog: 'se', channel: '*' })).toBe('en · Catalog: se');
  });
});

describe('itemsFromEdits', () => {
  it('turns a cleared value into a removal', () => {
    expect(
      itemsFromEdits([
        {
          attributeId: 'a',
          locale: '*',
          catalog: '*',
          channel: '*',
          change: { action: 'set', value: 'x' }
        },
        { attributeId: 'b', locale: 'en', catalog: '*', channel: '*', change: { action: 'clear' } }
      ])
    ).toEqual([
      { attribute_id: 'a', locale: '*', catalog: '*', channel: '*', value: 'x' },
      { attribute_id: 'b', locale: 'en', catalog: '*', channel: '*', value: null }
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
      catalog: '*',
      channel: '*',
      value: 1,
      base_value: null,
      current_value: null,
      source: 'ui',
      attribute: { id: 'a', code: 'a', label: 'A' }
    });
    expect(reviewState({})).toEqual({ stale: 0, refused: 0 });
    expect(reviewState({ items: [item(true, null), item(false, 'No'), item(true, 'No')] })).toEqual(
      { stale: 2, refused: 2 }
    );
  });
});

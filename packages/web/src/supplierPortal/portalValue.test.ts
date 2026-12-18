import { describe, expect, it } from 'vitest';
import { draftKey, itemsOf, textToValue, valueToText } from './portalValue';

describe('portal values', () => {
  it('writes values as text and reads them back', () => {
    expect(valueToText('Boot', 'text')).toBe('Boot');
    expect(valueToText(4.5, 'number')).toBe('4.5');
    expect(valueToText(null, 'number')).toBe('');
    expect(valueToText(['a', 'b'], 'multi_select')).toBe('["a","b"]');
    expect(textToValue(' Boot ', 'text')).toEqual({ ok: true, value: 'Boot' });
    expect(textToValue('4,5', 'number')).toEqual({ ok: true, value: 4.5 });
    expect(textToValue('true', 'boolean')).toEqual({ ok: true, value: true });
    expect(textToValue('["a","b"]', 'multi_select')).toEqual({ ok: true, value: ['a', 'b'] });
  });

  it('takes empty text as no value and refuses what is not a value', () => {
    expect(textToValue('  ', 'number')).toEqual({ ok: true, value: null });
    expect(textToValue('abc', 'number')).toEqual({ ok: false });
    expect(textToValue('yes', 'boolean')).toEqual({ ok: false });
    expect(textToValue('{', 'multi_select')).toEqual({ ok: false });
  });

  it('sends what is filled in and what was cleared, and reports what is no value', () => {
    const attributes = [
      { id: 'sku', type: 'text' },
      { id: 'weight', type: 'number' },
      { id: 'name', type: 'text' }
    ];
    const initial = { [draftKey('name', 'en')]: 'Old', [draftKey('sku', '*')]: '' };
    const draft = {
      [draftKey('sku', '*')]: 'BOOT-1',
      [draftKey('weight', '*')]: 'heavy',
      [draftKey('name', 'en')]: ''
    };
    expect(itemsOf(draft, initial, attributes)).toEqual({
      items: [
        { attribute_id: 'sku', locale: '*', value: 'BOOT-1' },
        { attribute_id: 'name', locale: 'en', value: null }
      ],
      invalid: [draftKey('weight', '*')]
    });
    // Nothing that was empty and still is
    expect(itemsOf({ [draftKey('sku', '*')]: '' }, {}, attributes).items).toEqual([]);
  });
});

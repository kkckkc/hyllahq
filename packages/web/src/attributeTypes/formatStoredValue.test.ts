import { afterEach, describe, expect, it } from 'vitest';
import { applyPreferences } from '../i18n/i18n';
import { formatStoredValue, referencedIds } from './formatStoredValue';

const options = [
  { code: 'co', label: 'Cotton', retired: false },
  { code: 'wo', label: 'Wool', retired: true }
];

const resolve = {
  entity: (id: string) => (id === 'e1' ? 'Boot' : undefined),
  asset: (id: string) => (id === 'a1' ? 'boot.jpg' : undefined)
};

describe('formatStoredValue', () => {
  afterEach(() =>
    applyPreferences({ ui_language: 'en', time_zone: 'UTC', format_locale: 'en-GB' } as never)
  );

  it('writes prices, measurements and numbers with their units', () => {
    expect(
      formatStoredValue([{ amount: '12.50', currency: 'SEK' }], { type: 'price', config: {} })
    ).toBe('12.5 SEK');
    expect(
      formatStoredValue({ amount: 20000, unit: 'mm' }, { type: 'measurement', config: {} })
    ).toBe('20,000 mm');
    expect(formatStoredValue(1234.5, { type: 'number', config: {} })).toBe('1,234.5');
  });

  it('writes booleans and dates the way the user reads them', () => {
    expect(formatStoredValue(true, { type: 'boolean', config: {} })).toBe('Yes');
    expect(formatStoredValue(false, { type: 'boolean', config: {} })).toBe('No');
    expect(formatStoredValue('2026-03-05', { type: 'date', config: {} })).toBe('5 Mar 2026');
  });

  it('follows the interface language and number format', () => {
    applyPreferences({ ui_language: 'sv', time_zone: 'UTC', format_locale: 'sv-SE' } as never);
    expect(formatStoredValue(true, { type: 'boolean', config: {} })).toBe('Ja');
    expect(formatStoredValue('2026-03-05', { type: 'date', config: {} })).toBe('2026-03-05');
  });

  it('shows options by label, retired ones too, and unknown codes as they are', () => {
    const select = { type: 'select', config: { options } };
    expect(formatStoredValue('co', select)).toBe('Cotton');
    expect(formatStoredValue('wo', select)).toBe('Wool');
    expect(formatStoredValue('gone', select)).toBe('gone');
    expect(formatStoredValue(['co', 'wo'], { type: 'multi_select', config: { options } })).toBe(
      'Cotton, Wool'
    );
  });

  it('shows references by name, and by id until the name is known', () => {
    expect(formatStoredValue('e1', { type: 'entity_reference', config: {} }, resolve)).toBe('Boot');
    expect(formatStoredValue(['e1', 'e2'], { type: 'entity_reference', config: {} }, resolve)).toBe(
      'Boot, e2'
    );
    expect(formatStoredValue('a1', { type: 'asset_reference', config: {} }, resolve)).toBe(
      'boot.jpg'
    );
    expect(formatStoredValue('a2', { type: 'asset_reference', config: {} })).toBe('a2');
  });

  it('shows rich text as plain text and a table as its size', () => {
    expect(formatStoredValue('<p>Wa<b>ter</b>proof</p>', { type: 'rich_text', config: {} })).toBe(
      'Waterproof'
    );
    expect(formatStoredValue([{ a: 1 }, { a: 2 }], { type: 'table', config: {} })).toBe('2 rows');
    expect(formatStoredValue([{ a: 1 }], { type: 'table', config: {} })).toBe('1 row');
  });

  it('reads a value by its shape without an attribute, or of an unknown type', () => {
    expect(formatStoredValue(undefined, undefined)).toBe('');
    expect(formatStoredValue(null, undefined)).toBe('');
    expect(formatStoredValue('red', undefined)).toBe('red');
    expect(formatStoredValue({ amount: '9.90', currency: 'EUR' }, undefined)).toBe('9.9 EUR');
    expect(formatStoredValue({ a: 1 }, { type: 'acme.thing', config: {} })).toBe('{"a":1}');
    expect(formatStoredValue(['x'.repeat(200)], undefined)).toHaveLength(120);
  });
});

describe('referencedIds', () => {
  it('lists the records a value points at by the type of its attribute', () => {
    expect(referencedIds(['e1', 'e2'], { type: 'entity_reference', config: {} })).toEqual({
      entity: ['e1', 'e2'],
      asset: []
    });
    expect(referencedIds('a1', { type: 'asset_reference', config: {} })).toEqual({
      entity: [],
      asset: ['a1']
    });
    expect(referencedIds('x', { type: 'text', config: {} })).toEqual({ entity: [], asset: [] });
  });
});

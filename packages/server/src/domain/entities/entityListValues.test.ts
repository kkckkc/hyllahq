import { describe, expect, it } from 'vitest';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { appliesToType, listDisplayValue } from './entityListValues';

const attribute = (overrides: Partial<AttributeDb>): AttributeDb => ({
  id: 'a',
  workspace_id: 'default',
  code: 'a',
  label: 'A',
  labels: {},
  description: '',
  type: 'text',
  config: {},
  scope_kind: 'global',
  scope_id: null,
  localizable: false,
  scopable: false,
  key_attribute: true,
  overridable: false,
  sources: ['ui', 'rule:*', '*'],
  sort_order: 0,
  archived: false,
  created_at: new Date(0),
  updated_at: new Date(0),
  ...overrides
});

describe('listDisplayValue', () => {
  it('prefers the value without locale and channel, then the first', () => {
    expect(listDisplayValue(attribute({}), { '||': 'plain', 'en||': 'english' })).toBe('plain');
    expect(listDisplayValue(attribute({}), { 'en||': 'english', 'sv||': 'svenska' })).toBe(
      'english'
    );
  });

  it('formats simple types', () => {
    const scoped = { 'en||': 'english', 'sv||': 'svenska', '||': 'plain', '||web': 'web' };
    expect(listDisplayValue(attribute({}), scoped, { locale: 'sv' })).toBe('svenska');
    expect(listDisplayValue(attribute({}), scoped, { channel: 'web' })).toBe('web');
    expect(listDisplayValue(attribute({}), scoped, { locale: 'de' })).toBe('plain');
    expect(listDisplayValue(attribute({}), { 'en||': 'english' }, { locale: 'sv' })).toBeNull();
    expect(listDisplayValue(attribute({ type: 'number' }), { '||': 4.5 })).toBe('4.5');
    expect(listDisplayValue(attribute({ type: 'boolean' }), { '||': false })).toBe('No');
    const config = { options: [{ code: 'red', label: 'Red' }] };
    expect(listDisplayValue(attribute({ type: 'select', config }), { '||': 'red' })).toBe('Red');
    expect(
      listDisplayValue(attribute({ type: 'multi_select', config }), {
        '||': ['red', 'blue']
      })
    ).toBe('Red, blue');
  });

  it('has no text for missing values and complex types', () => {
    expect(listDisplayValue(attribute({}), undefined)).toBeNull();
    expect(listDisplayValue(attribute({}), { '||': '' })).toBeNull();
    expect(listDisplayValue(attribute({ type: 'price' }), { '||': { EUR: 1 } })).toBeNull();
  });
});

describe('appliesToType', () => {
  it('accepts global attributes and those of the type', () => {
    expect(appliesToType(attribute({}), 't')).toBe(true);
    expect(appliesToType(attribute({ scope_kind: 'entity_type', scope_id: 't' }), 't')).toBe(true);
    expect(appliesToType(attribute({ scope_kind: 'entity_type', scope_id: 'u' }), 't')).toBe(false);
    expect(appliesToType(attribute({ scope_kind: 'family', scope_id: 'f' }), 't')).toBe(false);
  });
});

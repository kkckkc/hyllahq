import { catalogScope, channelScope } from './contentScope';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { changeFromDraft, draftFromValue, editKey, initialValues, valueCell } from './valueDraft';

const base = {
  id: '1',
  workspace: 'default',
  code: 'c',
  label: 'C',
  labels: {},
  description: '',
  group_ids: [],
  scope: { kind: 'global' as const },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: ['ui', 'rule:*', '*'],
  own_sources: null,
  sources_from: { kind: 'default' as const },
  sort_order: 0,
  archived: false,
  created_at: '',
  updated_at: ''
};

const text: Attribute = { ...base, type: 'text', config: {} };
const number: Attribute = { ...base, type: 'number', config: { decimals: 0 } };
const measurement: Attribute = {
  ...base,
  type: 'measurement',
  config: { family: 'length', default_unit: 'cm' }
};
const price: Attribute = { ...base, type: 'price', config: {} };
const table: Attribute = {
  ...base,
  type: 'table',
  config: {
    columns: [
      { code: 'name', label: 'Name', kind: 'text', required: false },
      { code: 'qty', label: 'Qty', kind: 'integer', required: false },
      { code: 'ok', label: 'Ok', kind: 'boolean', required: false }
    ]
  }
};
const single: Attribute = {
  ...base,
  type: 'entity_reference',
  config: { entity_types: ['product'], multiple: false }
};

const roundTrip = (attribute: Attribute, value: unknown) =>
  changeFromDraft(attribute, draftFromValue(attribute, value));

describe('value cell', () => {
  it('only scopes by what the attribute is scoped by', () => {
    expect(valueCell(text, 'en', channelScope('web'))).toEqual({
      locale: '*',
      catalog: '*',
      channel: '*'
    });
    expect(valueCell({ ...text, localizable: true }, 'en', channelScope('web'))).toEqual({
      locale: 'en',
      catalog: '*',
      channel: '*'
    });
    expect(valueCell({ ...text, scopable: true }, 'en', channelScope('web'))).toEqual({
      locale: '*',
      catalog: '*',
      channel: 'web'
    });
    expect(valueCell({ ...text, scopable: true }, 'en', catalogScope('se'))).toEqual({
      locale: '*',
      catalog: 'se',
      channel: '*'
    });
  });
});

describe('value draft', () => {
  it('round-trips each shape', () => {
    expect(roundTrip(text, 'Hello')).toEqual({ action: 'set', value: 'Hello' });
    expect(roundTrip(number, 12)).toEqual({ action: 'set', value: 12 });
    expect(roundTrip(measurement, { amount: 2.5, unit: 'm' })).toEqual({
      action: 'set',
      value: { amount: 2.5, unit: 'm' }
    });
    expect(roundTrip(price, [{ amount: '19.90', currency: 'EUR' }])).toEqual({
      action: 'set',
      value: [{ amount: '19.90', currency: 'EUR' }]
    });
    expect(roundTrip({ ...base, type: 'boolean', config: {} }, false)).toEqual({
      action: 'set',
      value: false
    });
    expect(
      roundTrip({ ...base, type: 'multi_select', config: { options: [] } }, ['a', 'b'])
    ).toEqual({ action: 'set', value: ['a', 'b'] });
    expect(roundTrip(table, [{ name: 'A', qty: 3, ok: true }])).toEqual({
      action: 'set',
      value: [{ name: 'A', qty: 3, ok: true }]
    });
  });

  it('clears empty drafts', () => {
    expect(roundTrip(text, undefined)).toEqual({ action: 'clear' });
    expect(roundTrip(text, '  ')).toEqual({ action: 'clear' });
    expect(roundTrip(price, [])).toEqual({ action: 'clear' });
    expect(roundTrip(measurement, undefined)).toEqual({ action: 'clear' });
  });

  it('defaults the unit of a measurement', () => {
    expect(draftFromValue(measurement, undefined)).toEqual({
      kind: 'measurement',
      amount: '',
      unit: 'cm'
    });
  });

  it('sends a single reference as an id and keeps what is not a number as typed', () => {
    expect(changeFromDraft(single, { kind: 'list', items: ['x'] })).toEqual({
      action: 'set',
      value: 'x'
    });
    expect(changeFromDraft(number, { kind: 'text', text: 'abc' })).toEqual({
      action: 'set',
      value: 'abc'
    });
  });
});

describe('initialValues', () => {
  it('sends set values with their cell and leaves out emptied drafts', () => {
    const localized: Attribute = { ...text, id: 'a', localizable: true };
    const result = initialValues([
      {
        attribute: localized,
        locale: 'sv',
        catalog: 'se',
        channel: '*',
        draft: { kind: 'text', text: 'Sko' }
      },
      {
        attribute: number,
        locale: '*',
        catalog: 'se',
        channel: '*',
        draft: { kind: 'text', text: ' ' }
      }
    ]);
    expect(result).toEqual([
      { attribute_id: 'a', locale: 'sv', catalog: 'se', channel: '*', value: 'Sko' }
    ]);
  });

  it('keys an edit by attribute, locale, catalog and channel, as the server reports errors', () => {
    expect(editKey('a', { locale: 'sv', catalog: 'se', channel: '*' })).toBe('a:sv:se:*');
  });
});

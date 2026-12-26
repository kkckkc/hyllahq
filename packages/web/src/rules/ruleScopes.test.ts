import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import {
  conditionReads,
  placeLabels,
  placesWithoutResult,
  placesWritten,
  scopeItems,
  startingScopes
} from './ruleScopes';

const attribute = (id: string, localizable: boolean, scopable: boolean) =>
  ({ id, localizable, scopable }) as Attribute;

const name = attribute('name', true, false);
const text = attribute('text', true, true);
const brand = attribute('brand', false, false);

describe('ruleScopes', () => {
  it('starts with the languages in use and every channel', () => {
    const locales = [
      { code: 'en', enabled: true },
      { code: 'fi', enabled: false }
    ];
    expect(startingScopes(locales, [{ code: 'web' }])).toEqual({
      locales: ['en'],
      channels: ['web']
    });
  });

  it('keeps a chosen language that is gone in the list', () => {
    expect(scopeItems([{ code: 'en', label: 'English' }], ['en', 'xx'])).toEqual([
      { value: 'en', label: 'English' },
      { value: 'xx', label: 'xx' }
    ]);
  });

  it('tells how conditions are read for what the rule writes', () => {
    const read = (target: Attribute | undefined) =>
      conditionReads(['name', 'text', 'brand', undefined], target, [name, text, brand]);
    expect(read(undefined)).toEqual({
      byLocale: [name, text],
      byChannel: [text],
      fixed: [brand],
      unreadable: []
    });
    expect(read(text).unreadable).toEqual([]);
    expect(read(name).unreadable).toEqual([text]);
    expect(read(brand).unreadable).toEqual([name, text]);
  });

  it('finds where a preview has no result', () => {
    const change = { attribute_id: 'text', locale: 'sv', channel: 'web', before: null, after: 'x' };
    const error = { attribute_id: 'text', locale: 'en', channel: 'web', code: 'a', message: 'b' };
    const record = { entity_id: '1', name: 'One', changes: [change], errors: [error] };
    const places = placesWritten({ locales: ['en', 'sv', 'fi'], channels: ['web'] }, [text]);
    expect(placesWithoutResult(places, [record])).toEqual([{ locale: 'fi', channel: 'web' }]);
  });

  it('writes each attribute only where it varies', () => {
    const scopes = { locales: ['en', 'sv'], channels: ['web'] };
    expect(placesWritten(scopes, [name, brand, name])).toEqual([
      { locale: 'en', channel: '*' },
      { locale: 'sv', channel: '*' },
      { locale: '*', channel: '*' }
    ]);
  });

  it('names a place without what the attribute does not vary by', () => {
    const locales = [{ code: 'sv', label: 'Swedish' }];
    expect(placeLabels({ locale: 'sv', channel: '*' }, locales, [])).toEqual(['Swedish']);
    expect(placeLabels({ locale: '*', channel: '*' }, locales, [])).toEqual([]);
  });
});

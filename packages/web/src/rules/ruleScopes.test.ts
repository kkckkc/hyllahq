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
    const change = {
      attribute_id: 'text',
      locale: 'sv',
      channel: 'web',
      catalog: '*',
      before: null,
      after: 'x'
    };
    const error = {
      attribute_id: 'text',
      locale: 'en',
      channel: 'web',
      catalog: '*',
      code: 'a',
      message: 'b'
    };
    const record = { changes: [change], errors: [error] };
    const places = placesWritten({ locales: ['en', 'sv', 'fi'], channels: ['web'] }, [text]);
    expect(placesWithoutResult(places, [record])).toEqual([
      { locale: 'fi', channel: 'web', catalog: '*' }
    ]);
  });

  it('writes each attribute only where it varies', () => {
    const scopes = { locales: ['en', 'sv'], channels: ['web'] };
    expect(placesWritten(scopes, [name, brand, name])).toEqual([
      { locale: 'en', channel: '*', catalog: '*' },
      { locale: 'sv', channel: '*', catalog: '*' },
      { locale: '*', channel: '*', catalog: '*' }
    ]);
  });

  it('writes for the catalogs of a rule in place of channels', () => {
    const scopes = { locales: ['en'], channels: ['*'], catalogs: ['germany', 'norway'] };
    expect(placesWritten(scopes, [text])).toEqual([
      { locale: 'en', channel: '*', catalog: 'germany' },
      { locale: 'en', channel: '*', catalog: 'norway' }
    ]);
    const labels = [{ code: 'norway', label: 'Norway' }];
    expect(placeLabels({ locale: '*', channel: '*', catalog: 'norway' }, [], [], labels)).toEqual([
      'Norway'
    ]);
  });

  it('names a place without what the attribute does not vary by', () => {
    const locales = [{ code: 'sv', label: 'Swedish' }];
    expect(placeLabels({ locale: 'sv', channel: '*', catalog: '*' }, locales, [], [])).toEqual([
      'Swedish'
    ]);
    expect(placeLabels({ locale: '*', channel: '*', catalog: '*' }, locales, [], [])).toEqual([]);
  });
});

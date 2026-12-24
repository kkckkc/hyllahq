import { describe, expect, it } from 'vitest';
import { cleanRule } from './cleanRule';

describe('cleanRule', () => {
  it('drops empty criteria and too short text', () => {
    expect(
      cleanRule({ entity_type_id: 'p', status: undefined, family_ids: [], catalog: '', q: 'ab' })
    ).toEqual({
      entity_type_id: 'p',
      status: undefined,
      family_ids: undefined,
      catalog: undefined,
      attribute_filters: undefined,
      q: undefined
    });
  });

  it('keeps completeness only with a limit, a channel and a locale, which can be empty', () => {
    const given = { completeness_channel: 'web', completeness_locale: '', completeness_max: 99 };
    expect(cleanRule({ entity_type_id: 'p', ...given })).toEqual({ entity_type_id: 'p', ...given });
    for (const key of Object.keys(given)) {
      expect(cleanRule({ entity_type_id: 'p', ...given, [key]: undefined })).toEqual({
        entity_type_id: 'p'
      });
    }
  });

  it('keeps a signal only with what narrows its kind, and never how it sorts', () => {
    const rating = {
      entity_type_id: 'p',
      signal_channel: 'web',
      signal_kind: 'rating',
      signal_locale: ''
    } as const;
    expect(cleanRule({ ...rating, signal_max: 3, signal_sort: 'asc' })).toEqual({
      ...rating,
      signal_max: 3
    });
    expect(cleanRule({ ...rating, signal_min: 0 })).toEqual({ ...rating, signal_min: 0 });
    expect(cleanRule({ ...rating, signal_sort: 'asc' })).toEqual({ entity_type_id: 'p' });
    expect(cleanRule({ ...rating, signal_statuses: ['live'] })).toEqual({ entity_type_id: 'p' });
    expect(cleanRule({ ...rating, signal_channel: undefined, signal_max: 3 })).toEqual({
      entity_type_id: 'p'
    });
    const listing = { ...rating, signal_kind: 'listing_status' } as const;
    expect(cleanRule({ ...listing, signal_statuses: ['live'], signal_max: 3 })).toEqual({
      ...listing,
      signal_statuses: ['live']
    });
  });

  it('keeps the locale of attribute values only with attribute criteria', () => {
    const attribute_filters = [{ attribute_id: 'a', values: ['red'] }];
    expect(cleanRule({ entity_type_id: 'p', locale: 'sv', attribute_filters }).locale).toBe('sv');
    expect(cleanRule({ entity_type_id: 'p', locale: 'sv' }).locale).toBeUndefined();
  });

  it('keeps the other criteria', () => {
    const rule = {
      entity_type_id: 'p',
      channel: 'web',
      outdated_locale: 'sv',
      identifier_system: 'gtin'
    };
    expect(cleanRule(rule)).toEqual(rule);
  });
});

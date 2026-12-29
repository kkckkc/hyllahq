import { recordFilterInputSchema } from '@hyllahq/api-types/recordFilter';
import type { Rule } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import { validateCatalogSearch } from '../catalog/catalogSearch';
import { catalogDefaults, catalogRecordsSearch, readinessByLanguage } from './catalogOverview';

describe('catalogRecordsSearch', () => {
  it('gives a search that the record list takes as it is', () => {
    for (const search of [
      catalogRecordsSearch('sweden'),
      catalogRecordsSearch('sweden', { channel: 'web', locale: '' })
    ]) {
      expect(recordFilterInputSchema.safeParse(search.filter).success).toBe(true);
      expect(validateCatalogSearch(search)).toEqual(search);
    }
  });
});

describe('readinessByLanguage', () => {
  const row = (channel: string, locale: string, entity_type_id: string, incomplete: number) => ({
    channel,
    locale,
    entity_type_id,
    records: 4,
    complete: 4 - incomplete,
    incomplete_products: incomplete
  });

  it('adds up the record types of a channel, and names those that fall short', () => {
    expect(
      readinessByLanguage([
        row('app', 'sv', 'product', 0),
        row('web', 'en', 'product', 1),
        row('web', 'sv', 'product', 3),
        row('web', 'sv', 'part', 0)
      ])
    ).toEqual([
      {
        locale: 'sv',
        channels: [
          { channel: 'app', records: 4, complete: 4, incomplete: [] },
          {
            channel: 'web',
            records: 8,
            complete: 5,
            incomplete: [{ entityTypeId: 'product', products: 3 }]
          }
        ]
      },
      {
        locale: 'en',
        channels: [
          {
            channel: 'web',
            records: 4,
            complete: 3,
            incomplete: [{ entityTypeId: 'product', products: 1 }]
          }
        ]
      }
    ]);
  });
});

describe('catalogDefaults', () => {
  const rule = (code: string, catalogs: string[], action: object) =>
    ({ code, catalogs, actions: [{ kind: 'default', attribute_id: 'terms', ...action }] }) as Rule;

  it('finds the rules for the catalog, with the value of each language', () => {
    const one = rule('one', ['germany', 'norway'], { value: '30 days' });
    const each = rule('each', ['germany'], { values: { en: 'Yes', sv: 'Ja' } });
    const rules = [one, each, rule('other', ['norway'], { value: 'x' }), rule('none', [], {})];
    expect(catalogDefaults(rules, 'germany', 'terms')).toEqual([
      { rule: one, values: [['', '30 days']] },
      {
        rule: each,
        values: [
          ['en', 'Yes'],
          ['sv', 'Ja']
        ]
      }
    ]);
    expect(catalogDefaults(rules, 'germany', 'brand')).toEqual([]);
  });
});

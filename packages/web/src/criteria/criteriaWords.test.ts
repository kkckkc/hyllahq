import { describe, expect, it } from 'vitest';
import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { Condition } from '@hyllahq/api-types/recordFilter';
import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';
import { conditionWords, criteriaWords } from './criteriaWords';

const names = {
  entityType: (id: string) => `type ${id}`,
  family: (id: string) => `family ${id}`,
  catalog: (code: string) => `catalog ${code}`,
  attribute: (id: string) => `attribute ${id}`,
  category: (id: string) => `category ${id}`,
  tree: (code: string) => `tree ${code}`,
  channel: (code: string) => `channel ${code}`,
  locale: (code: string) => `locale ${code}`,
  value: (_id: string, value: string) => value,
  bound: (_id: string, bound: string) => `${bound} kg`,
  stored: (_id: string, value: unknown) => `stored ${String(value)}`
};

/** The words of a filter in the old form. */
const flatWords = (
  {
    entity_type_id,
    applies_to,
    ...filter
  }: EntitySearchFilterInput & Pick<CategoryRule, 'entity_type_id' | 'applies_to' | 'any_of'>,
  given: typeof names
) =>
  criteriaWords(
    { entity_type_id, applies_to, record_filter: fromFlatFilter(filter).record_filter },
    given
  );

describe('criteriaWords', () => {
  it('names the type first and each criterion that narrows it', () => {
    const words = flatWords(
      { entity_type_id: 'p', status: 'active', family_ids: ['a', 'b'], catalog: 'eu', q: 'sale' },
      names
    );
    expect(words).toHaveLength(5);
    expect(words[0]).toContain('type p');
    expect(words[2]).toContain('family a, family b');
  });

  it('says when variants are meant, and that any of the criteria is enough', () => {
    const any_of = [
      { status: 'active' as const },
      { locale: 'sv', attribute_filters: [{ attribute_id: 'a', values: ['red'] }] }
    ];
    const words = flatWords({ entity_type_id: 'p', applies_to: 'variants', any_of }, names);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatch(/variants.*type p/i);
    expect(words[1]).toMatch(/any of: status active or attribute a is red \(locale sv\)/i);
    // A single one reads like any other criterion
    expect(flatWords({ entity_type_id: 'p', any_of: [any_of[0]!] }, names)).toEqual(
      flatWords({ entity_type_id: 'p', status: 'active' }, names)
    );
  });

  it('names the other filters of the record list', () => {
    const words = flatWords(
      {
        entity_type_id: 'p',
        category_ids: ['shoes'],
        uncategorized_tree: 'range',
        identifier_system: 'gtin',
        channel: 'web',
        outdated_locale: 'sv',
        completeness_channel: 'web',
        completeness_locale: 'en',
        completeness_max: 99,
        signal_channel: 'shop',
        signal_kind: 'rating',
        signal_max: 3
      },
      names
    );
    expect(words).toHaveLength(8);
    const text = words.join(' | ');
    for (const part of [
      'category shoes',
      'tree range',
      'gtin',
      'channel web',
      'locale sv',
      '99',
      'locale en',
      'channel shop'
    ]) {
      expect(text).toContain(part);
    }
  });

  it('says the lower limit of completeness with where it is scored', () => {
    const words = flatWords(
      {
        entity_type_id: 'p',
        completeness_channel: 'web',
        completeness_locale: 'en',
        completeness_min: 80
      },
      names
    );
    expect(words).toHaveLength(2);
    expect(words[1]).toContain('80');
    expect(words[1]).toContain('channel web · locale en');
  });

  it('says what readiness is about', () => {
    const about = { entity_type_id: 'p', readiness_channel: 'web', readiness_locale: 'en' };
    const ready = flatWords({ ...about, readiness: 'ready' }, names);
    const blocked = flatWords({ ...about, readiness: 'not_ready' }, names);
    expect(ready[1]).toContain('channel web · locale en');
    expect(blocked[1]).toContain('channel web · locale en');
    expect(blocked[1]).not.toBe(ready[1]);
    expect(flatWords(about, names)).toHaveLength(1);
  });

  it('leaves out what narrows nothing', () => {
    expect(
      flatWords(
        {
          entity_type_id: 'p',
          locale: 'en',
          completeness_channel: 'web',
          completeness_locale: 'en'
        },
        names
      )
    ).toHaveLength(1);
  });

  it('says where a signal is reported, also when that is the whole channel', () => {
    const signal = (signal_locale?: string) =>
      flatWords(
        {
          entity_type_id: 'p',
          signal_channel: 'shop',
          signal_kind: 'rating',
          signal_max: 3,
          signal_locale
        },
        names
      )[1];
    expect(signal('sv')).toBe(`${signal()} (locale sv)`);
    expect(signal('')).toBe(`${signal()} (the whole channel)`);
  });
});

describe('attribute criteria', () => {
  it('reads values and ranges', () => {
    const words = flatWords(
      {
        entity_type_id: 'p',
        attribute_filters: [
          { attribute_id: 'color', values: ['red', 'blue'] },
          { attribute_id: 'weight', min: '2' }
        ]
      },
      names
    );
    expect(words).toHaveLength(3);
    expect(words[1]).toContain('red, blue');
    expect(words[2]).toContain('2 kg');
  });

  it('reads every test of an attribute', () => {
    const about = { field: 'attribute', attribute_id: 'vat' } as const;
    const words = (condition: Condition) => conditionWords(condition, names);
    expect(words({ ...about, op: 'equals', value: 25 })).toBe('attribute vat equals stored 25');
    expect(words({ ...about, op: 'not_equals', value: 25 })).toBe(
      'attribute vat does not equal stored 25'
    );
    expect(words({ ...about, op: 'none_of', values: ['a', 'b'] })).toBe(
      'attribute vat is not a, b'
    );
    expect(words({ ...about, op: 'contains', text: 'TBD' })).toBe('attribute vat contains “TBD”');
    expect(words({ ...about, op: 'not_contains', text: 'TBD' })).toBe(
      'attribute vat does not contain “TBD”'
    );
    expect(words({ ...about, op: 'at_least', count: 3 })).toBe(
      'attribute vat has at least 3 values'
    );
    expect(words({ ...about, op: 'at_most', count: 1 })).toBe('attribute vat has at most 1 value');
    expect(words({ ...about, op: 'is_empty' })).toBe('attribute vat is empty');
    expect(words({ ...about, op: 'is_not_empty', locale: 'sv', channel: 'web' })).toBe(
      'attribute vat is not empty (channel web · locale sv)'
    );
  });
});

describe('negative conditions', () => {
  it('say that they are', () => {
    const none = { op: 'none_of' } as const;
    const conditions: Condition[] = [
      { ...none, field: 'status', values: ['draft', 'archived'] },
      { ...none, field: 'family', values: ['a'] },
      { ...none, field: 'catalog', values: ['eu'] },
      { ...none, field: 'category', values: ['shoes'] },
      { field: 'identifier', op: 'is_empty', system: 'gtin' }
    ];
    expect(conditions.map(one => conditionWords(one, names))).toEqual([
      'not status Draft, Archived',
      'not in family family a',
      'not in catalog catalog eu',
      'not in category category shoes',
      'without an identifier in gtin'
    ]);
  });
});

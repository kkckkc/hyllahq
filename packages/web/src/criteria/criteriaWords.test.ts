import { describe, expect, it } from 'vitest';
import { criteriaWords } from './criteriaWords';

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

describe('criteriaWords', () => {
  it('names the type first and each criterion that narrows it', () => {
    const words = criteriaWords(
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
    const words = criteriaWords({ entity_type_id: 'p', applies_to: 'variants', any_of }, names);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatch(/variants.*type p/i);
    expect(words[1]).toMatch(/any of: status active or attribute a is red, .*locale sv/i);
    // A single one reads like any other criterion
    expect(criteriaWords({ entity_type_id: 'p', any_of: [any_of[0]!] }, names)).toEqual(
      criteriaWords({ entity_type_id: 'p', status: 'active' }, names)
    );
  });

  it('names the other filters of the record list', () => {
    const words = criteriaWords(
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
    const words = criteriaWords(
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
    const ready = criteriaWords({ ...about, readiness: 'ready' }, names);
    const blocked = criteriaWords({ ...about, readiness: 'not_ready' }, names);
    expect(ready[1]).toContain('channel web · locale en');
    expect(blocked[1]).toContain('channel web · locale en');
    expect(blocked[1]).not.toBe(ready[1]);
    expect(criteriaWords(about, names)).toHaveLength(1);
  });

  it('leaves out what narrows nothing', () => {
    expect(
      criteriaWords(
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
      criteriaWords(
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

  it('counts criteria it has no words for', () => {
    const later = { entity_type_id: 'p', something_new: true };
    expect(criteriaWords(later, names)).toHaveLength(2);
  });
});

describe('attribute criteria', () => {
  it('reads values and ranges', () => {
    const words = criteriaWords(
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

  it('reads the conditions of a rule, after what else is asked', () => {
    const words = criteriaWords(
      {
        entity_type_id: 'p',
        family_ids: ['a'],
        conditions: [
          { operator: 'equals', attribute_id: 'vat', value: 25 },
          { operator: 'is_empty', attribute_id: 'brand' },
          { operator: 'is_not_empty', attribute_id: 'color' }
        ]
      },
      names
    );
    expect(words.slice(1)).toEqual([
      'in family family a',
      'attribute vat equals stored 25',
      'attribute brand is empty',
      'attribute color is not empty'
    ]);
  });
});

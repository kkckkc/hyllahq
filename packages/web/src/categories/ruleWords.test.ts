import { describe, expect, it } from 'vitest';
import { cleanRule, ruleWords } from './ruleWords';

const names = {
  entityType: (id: string) => `type ${id}`,
  family: (id: string) => `family ${id}`,
  catalog: (code: string) => `catalog ${code}`,
  category: (id: string) => `category ${id}`,
  channel: (code: string) => `channel ${code}`,
  locale: (code: string) => `locale ${code}`,
  attribute: (id: string) => `attribute ${id}`,
  value: (_id: string, value: string) => value
};

describe('ruleWords', () => {
  it('names the type first and each criterion that narrows it', () => {
    const words = ruleWords(
      { entity_type_id: 'p', status: 'active', family_ids: ['a', 'b'], catalog: 'eu', q: 'sale' },
      names
    );
    expect(words).toHaveLength(5);
    expect(words[0]).toContain('type p');
    expect(words[2]).toContain('family a, family b');
  });

  it('counts the criteria the editor does not offer', () => {
    const words = ruleWords(
      { entity_type_id: 'p', outdated_locale: 'sv', identifier_system: 'gtin' },
      names
    );
    expect(words).toHaveLength(2);
    expect(words[1]).toContain('2');
  });

  it('names categories, the channel and completeness with where it is scored', () => {
    const words = ruleWords(
      {
        entity_type_id: 'p',
        category_ids: ['a', 'b'],
        channel: 'web',
        locale: 'sv',
        completeness_channel: 'web',
        completeness_locale: 'en',
        completeness_min: 80
      },
      names
    );
    // The locale only says which attribute values are read, and there is no such criterion
    expect(words).toHaveLength(4);
    expect(words[1]).toContain('category a, category b');
    expect(words[2]).toContain('channel web');
    expect(words[3]).toContain('80');
    expect(words[3]).toContain('channel web · locale en');
  });

  it('says nothing of a scoring that limits nothing', () => {
    expect(
      ruleWords(
        { entity_type_id: 'p', completeness_channel: 'web', completeness_locale: 'en' },
        names
      )
    ).toHaveLength(1);
  });
});

describe('attribute criteria', () => {
  it('reads values and ranges', () => {
    const words = ruleWords(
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
    expect(words[2]).toContain('2');
  });
});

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
});

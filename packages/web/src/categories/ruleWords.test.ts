import { describe, expect, it } from 'vitest';
import { cleanRule, ruleWords } from './ruleWords';

const names = {
  entityType: (id: string) => `type ${id}`,
  family: (id: string) => `family ${id}`,
  catalog: (code: string) => `catalog ${code}`,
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
    expect(ruleWords({ entity_type_id: 'p', completeness_max: 99 }, names)).toHaveLength(2);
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

import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import { describe, expect, it } from 'vitest';
import { mappingWords, renditionWords, templateWords } from './channelSummary';

const localeLabel = (code: string) => ({ sv: 'Swedish' })[code] ?? code;
const mapping = {
  attribute_id: 'a1',
  target_field: 'weight',
  ...NO_MAPPING_SETTINGS
};

describe('mappingWords', () => {
  it('says nothing of a mapping that only renames', () => {
    expect(mappingWords(mapping, localeLabel)).toEqual([]);
  });

  it('tells the unit, with its decimals when it is rounded', () => {
    expect(mappingWords({ ...mapping, unit: 'kg' }, localeLabel)).toEqual(['in kg']);
    expect(mappingWords({ ...mapping, unit: 'kg', decimals: 2 }, localeLabel)).toEqual([
      'in kg with 2 decimals'
    ]);
  });

  it('counts a value once, however many languages replace it', () => {
    expect(
      mappingWords(
        { ...mapping, value_map: { red: 'R' }, locale_value_maps: { sv: { red: 'Röd' } } },
        localeLabel
      )
    ).toEqual(['1 value replaced', 'differs in Swedish']);
  });

  it('tells when an attribute is kept from the public', () => {
    expect(mappingWords({ ...mapping, passport_access: 'safety' }, localeLabel)[0]).toMatch(
      /^in the passport: Restricted/
    );
  });
});

describe('templateWords', () => {
  it('tells the limit and the languages with a text of their own', () => {
    const template = { target_field: 'title', template: '{name}', locale_templates: {} };
    expect(templateWords(template, localeLabel)).toEqual([]);
    expect(
      templateWords(
        {
          ...template,
          limit: { max: 150, unit: 'characters' },
          locale_templates: { sv: '{namn}' }
        },
        localeLabel
      )
    ).toEqual(['at most 150 characters', 'differs in Swedish']);
  });
});

describe('renditionWords', () => {
  it('tells the format and the size', () => {
    expect(
      renditionWords({
        code: 'large',
        format: 'jpg',
        max_width: 2000,
        max_height: 1500,
        fit: 'inside',
        quality: 80
      })
    ).toBe('large: JPG, at most 2000 × 1500 px');
  });
});

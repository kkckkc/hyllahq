import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import { describe, expect, it } from 'vitest';
import { NO_LIMIT } from '../lib/templateLimitDraft';
import {
  cleanMappings,
  cleanTemplates,
  describeLevel,
  eligibleTrees,
  emptyMapping,
  emptyTemplate,
  levelChoices,
  type MappingDraft,
  mappingDraft,
  mappingProblem,
  nextTreeLink,
  parseCurrencies,
  withDraft,
  withField
} from './channelDraft';

describe('describeLevel', () => {
  it('names the main product, and the variants below it by their level', () => {
    expect(describeLevel(null)).toBe('Main product');
    expect(describeLevel(0)).toBe('Main product');
    expect(describeLevel(1)).toBe('Variants, level 2');
  });
});

describe('levelChoices', () => {
  it('reaches the level of the channel, however deep', () => {
    expect(levelChoices(null)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(levelChoices(7).at(-1)).toBe(7);
  });
});

describe('eligibleTrees', () => {
  const trees = [
    { code: 'shared', catalog_code: null },
    { code: 'swedish', catalog_code: 'sweden' },
    { code: 'norwegian', catalog_code: 'norway' }
  ];

  it('offers the workspace trees and those of the catalog', () => {
    expect(eligibleTrees(trees, 'sweden').map(tree => tree.code)).toEqual(['shared', 'swedish']);
  });

  it('offers only the workspace trees to a channel outside the catalogs', () => {
    expect(eligibleTrees(trees, null).map(tree => tree.code)).toEqual(['shared']);
  });
});

describe('nextTreeLink', () => {
  it('suggests an unused tree and role', () => {
    expect(nextTreeLink([], ['shop'])).toEqual({
      tree_code: 'shop',
      role: 'navigation'
    });
    expect(nextTreeLink([{ tree_code: 'shop', role: 'navigation' }], ['shop'])).toEqual({
      tree_code: 'shop',
      role: 'classification'
    });
  });

  it('gives nothing when every tree and role is taken or there are no trees', () => {
    expect(nextTreeLink([], [])).toBeNull();
    expect(
      nextTreeLink(
        [
          { tree_code: 'shop', role: 'navigation' },
          { tree_code: 'shop', role: 'classification' }
        ],
        ['shop']
      )
    ).toBeNull();
  });
});

describe('parseCurrencies', () => {
  it('reads blank as any currency', () => {
    expect(parseCurrencies('  ')).toEqual({ codes: [], problem: null });
  });

  it('upper cases, sorts and removes duplicates', () => {
    expect(parseCurrencies('sek, eur sek')).toEqual({ codes: ['EUR', 'SEK'], problem: null });
  });

  it('explains a bad code', () => {
    expect(parseCurrencies('SEK, euro').problem).toMatch(/EURO/);
  });
});

const attributes = [
  { id: 'a', code: 'brand', type: 'text' },
  { id: 'b', code: 'length', type: 'measurement' },
  { id: 'c', code: 'photo', type: 'asset_reference' }
];
const locales = new Set(['sv']);
const mapping = (change: Partial<MappingDraft>): MappingDraft => ({ ...emptyMapping(), ...change });
const entry = (from: string, to: string) => ({ id: `${from}-${to}`, from, to });
const template = (target_field: string, text: string, sv?: string) => ({
  target_field,
  texts: { '': text, ...(sv === undefined ? {} : { sv }) },
  limit: NO_LIMIT
});
const problemOf = (rows: MappingDraft[], templates = [template('', '')]) =>
  mappingProblem(rows, templates, attributes);

describe('mappings', () => {
  it('drops incomplete rows and trims field names', () => {
    expect(
      cleanMappings(
        [
          mapping({ attribute_id: 'a', target_field: ' maker ' }),
          mapping({ target_field: 'x' }),
          mapping({ attribute_id: 'b', target_field: ' ' })
        ],
        attributes,
        locales
      )
    ).toEqual([{ ...NO_MAPPING_SETTINGS, attribute_id: 'a', target_field: 'maker' }]);
  });

  it('keeps the settings the attribute and the locales can take', () => {
    const maps = {
      '': [entry('Acme', 'ACME'), entry('', 'x')],
      sv: [entry('Acme', 'Akme')],
      de: [entry('Acme', 'x')]
    };
    expect(
      cleanMappings(
        [
          mapping({ attribute_id: 'a', target_field: 'x', unit: 'cm', maps }),
          mapping({ attribute_id: 'b', target_field: 'y', unit: 'cm', decimals: '1', maps })
        ],
        attributes,
        locales
      )
    ).toMatchObject([
      {
        unit: null,
        value_map: { Acme: 'ACME' },
        locale_value_maps: { sv: { Acme: 'Akme' } }
      },
      { unit: 'cm', decimals: 1, value_map: {}, locale_value_maps: {} }
    ]);
  });

  it('keeps who sees an attribute in the passport', () => {
    const stored = {
      ...NO_MAPPING_SETTINGS,
      attribute_id: 'a',
      target_field: 'x',
      passport_access: 'composition' as const
    };
    expect(cleanMappings([mappingDraft(stored)], attributes, locales)).toEqual([stored]);
    // Also while the attributes are not known yet
    expect(cleanMappings([mappingDraft(stored)], [], locales)).toEqual([stored]);
  });

  it('finds an attribute or a field name used twice, templates included', () => {
    const x = mapping({ attribute_id: 'a', target_field: 'x' });
    expect(problemOf([x])).toBeNull();
    expect(problemOf([x, mapping({ attribute_id: 'a', target_field: 'y' })])).toMatch(/only once/);
    expect(problemOf([x, mapping({ attribute_id: 'b', target_field: ' x' })])).toMatch(
      /x is used more than once/
    );
    expect(problemOf([x], [template('x', '{brand}')])).toMatch(/x is used more than once/);
  });

  it('finds bad decimals, repeated values and settings without a field name', () => {
    const row = mapping({ attribute_id: 'b', target_field: 'x', unit: 'cm', decimals: '7' });
    expect(problemOf([row])).toMatch(/0 to 6/);
    expect(problemOf([{ ...row, target_field: '' }])).toMatch(/field name/);
    expect(
      problemOf([
        mapping({
          attribute_id: 'a',
          target_field: 'x',
          maps: { '': [entry('a', 'b'), entry('a', 'c')] }
        })
      ])
    ).toMatch(/more than once/);
  });
});

describe('templates', () => {
  it('drops empty rows and overrides', () => {
    expect(cleanTemplates([template('title', '{brand}', ' '), template('', '')], locales)).toEqual([
      { target_field: 'title', template: '{brand}', locale_templates: {} }
    ]);
  });

  it('explains a template that cannot be saved', () => {
    expect(problemOf([], [template('title', '{brand}')])).toBeNull();
    expect(problemOf([], [template('title', '')])).toMatch(/both/);
    expect(problemOf([], [template('', '{brand}')])).toMatch(/both/);
    expect(problemOf([], [template('title', '{brand')])).toMatch(/not closed/);
    expect(problemOf([], [template('title', 'a', '{nope}')])).toMatch(/nope/);
    expect(problemOf([], [template('title', '{photo}')])).toMatch(/photo/);
    expect(problemOf([], [template('title', 'a {brand')])).toMatch(/^title: .*character 3/);
    expect(problemOf([], [template('title', '{brand[0]}')])).toMatch(/several values/);
  });

  it('keeps the limit, and explains one that is not a length', () => {
    const limited = (max: string) => ({
      ...template('title', '{brand}'),
      limit: { max, unit: 'bytes' as const }
    });
    expect(cleanTemplates([limited('250')], locales)).toEqual([
      {
        target_field: 'title',
        template: '{brand}',
        locale_templates: {},
        limit: { max: 250, unit: 'bytes' }
      }
    ]);
    expect(problemOf([], [limited('250')])).toBeNull();
    expect(problemOf([], [limited('0')])).toMatch(/whole number/);
  });
});

describe('withField', () => {
  const fields = [{ target_field: 'title' }, { target_field: 'weight' }];

  it('changes a field in its place, also when it is renamed', () => {
    expect(withField(fields, 'title', { target_field: 'name' })).toEqual([
      { target_field: 'name' },
      { target_field: 'weight' }
    ]);
  });

  it('adds a new one last', () => {
    expect(withField(fields, null, { target_field: 'size' }).at(-1)).toEqual({
      target_field: 'size'
    });
  });
});

describe('withDraft', () => {
  const mapping = { ...emptyMapping(), attribute_id: 'a', target_field: 'title' };
  const template = { ...emptyTemplate(), target_field: 'title', texts: { '': '{name}' } };
  const other = { ...emptyMapping(), attribute_id: 'b', target_field: 'size' };

  it('moves a field that gets its value another way', () => {
    const original = { kind: 'mapping', field: 'title' } as const;
    expect(
      withDraft({ mappings: [mapping, other], templates: [] }, original, {
        kind: 'template',
        template
      })
    ).toEqual({ mappings: [other], templates: [template] });
  });

  it('leaves the fields of the other kind alone', () => {
    const renamed = { ...other, target_field: 'length' };
    expect(
      withDraft(
        { mappings: [other], templates: [template] },
        { kind: 'mapping', field: 'size' },
        { kind: 'mapping', mapping: renamed }
      )
    ).toEqual({ mappings: [renamed], templates: [template] });
    expect(
      withDraft({ mappings: [other], templates: [] }, null, { kind: 'template', template })
    ).toEqual({ mappings: [other], templates: [template] });
  });
});

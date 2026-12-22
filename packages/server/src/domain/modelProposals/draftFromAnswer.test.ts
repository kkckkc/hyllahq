import { describe, expect, it } from 'vitest';
import { draftFromAnswer } from './draftFromAnswer';
import { profileColumns } from './sampleProfile';
import { proposed, testAnswer, testAttribute, testModel } from './testModel';

const empty = { format: 'hyllahq.model', version: 1 } as const;
const column = (name: string, attribute: string, locale: string | null = null) => ({
  column: name,
  attribute,
  locale
});

describe('draftFromAnswer', () => {
  it('reuses what the workspace has', () => {
    const { draft } = draftFromAnswer(
      testAnswer({
        attributes: [proposed('name', 'text'), proposed('colour', 'text')],
        columns: [column('Name EN', 'name', 'en'), column('Name SV', 'name', 'sv')]
      }),
      profileColumns(['Name EN', 'Name SV'], [['Shoe', 'Sko']]),
      testModel()
    );
    expect(draft.entity_types).toEqual([
      { code: 'product', label: 'Product', existing: true, reference: false }
    ]);
    // It is in a base group of the type already
    expect(draft.attributes[0]).toMatchObject({ code: 'name', existing: true, groups: [] });
    expect(draft.attributes[1]).toMatchObject({ existing: false, groups: ['details'] });
    expect(draft.columns).toMatchObject([
      { attribute: 'name', locale: 'en' },
      { attribute: 'name', locale: 'sv' }
    ]);
  });

  it('gives another code to what clashes with something it cannot be', () => {
    const current = testModel();
    current.attributes!.push(
      testAttribute('size', { type: 'number', config: { decimals: 0 } }),
      testAttribute('fit', { scope: { kind: 'entity_type', code: 'brand' } })
    );
    const { draft } = draftFromAnswer(
      testAnswer({
        attributes: [proposed('size', 'text'), proposed('fit', 'text'), proposed('retired', 'text')]
      }),
      [],
      current
    );
    expect(draft.attributes.map(a => [a.code, a.existing])).toEqual([
      ['size_2', false],
      ['fit_2', false],
      ['retired_2', false]
    ]);
  });

  it('reads options and decimals from the file', () => {
    const { draft } = draftFromAnswer(
      testAnswer({
        attributes: [
          proposed('colour', 'select'),
          proposed('tags', 'multi_select'),
          proposed('weight', 'measurement', { unit_family: 'weight', unit: 'kg' }),
          proposed('score', 'number')
        ],
        columns: [
          column('Colour', 'colour'),
          column('Tags', 'tags'),
          column('Weight', 'weight'),
          column('Score', 'score')
        ]
      }),
      profileColumns(
        ['Colour', 'Tags', 'Weight', 'Score'],
        [
          ['Röd', 'new|sale', '1.5', '4.25'],
          ['röd', 'sale', '2', '3'],
          ['黒', '', '', '']
        ]
      ),
      empty
    );
    const [colour, tags, weight, score] = draft.attributes;
    expect(colour!.config).toEqual({
      options: [
        { code: 'rod', label: 'Röd' },
        { code: 'option', label: '黒' }
      ]
    });
    expect(draft.columns[0]!.value_map).toEqual({ Röd: 'rod', röd: 'rod', 黒: 'option' });
    expect(tags!.config).toMatchObject({ options: [{ code: 'new' }, { code: 'sale' }] });
    expect(weight!.config).toEqual({ family: 'weight', default_unit: 'kg' });
    expect(score!.config).toEqual({ decimals: 2 });
  });

  it('falls back to simpler types, and says so', () => {
    const { draft, notes } = draftFromAnswer(
      testAnswer({
        attributes: [
          proposed('weight', 'measurement', { unit_family: 'weight', unit: 'stones' }),
          proposed('colour', 'select'),
          proposed('maker', 'entity_reference', { target: 'maker' })
        ]
      }),
      [],
      empty
    );
    expect(draft.attributes.map(a => a.type)).toEqual(['number', 'text', 'text']);
    expect(notes).toHaveLength(3);
  });

  it('names a reference entity and points to it', () => {
    const answer = testAnswer({
      entity_types: [
        { code: 'product', label: 'Product', reference: false },
        { code: 'brand', label: 'Brand', reference: true }
      ]
    });
    const fresh = draftFromAnswer(answer, [], empty).draft;
    const brandGroup = fresh.groups.find(group => group.entity_type === 'brand')!.code;
    expect(fresh.attributes).toMatchObject([
      { code: 'name', key_attribute: true, groups: [brandGroup], existing: false },
      { code: 'brand', config: { entity_types: ['brand'] }, groups: ['details'] }
    ]);

    const extended = draftFromAnswer(answer, [], testModel()).draft;
    expect(extended.attributes[0]).toMatchObject({ code: 'name', existing: true });
    expect(extended.attributes[0]!.groups).toHaveLength(1);
  });

  it('preserves localized name columns when naming a reference entity', () => {
    const current = testModel();
    current.attributes![0]!.scope = { kind: 'entity_type', code: 'product' };
    const { draft } = draftFromAnswer(
      testAnswer({
        entity_types: [
          { code: 'product', label: 'Product', reference: false },
          { code: 'brand', label: 'Brand', reference: true }
        ],
        attributes: [proposed('name', 'text')],
        columns: [column('Name EN', 'name', 'en'), column('Name SV', 'name', 'sv')]
      }),
      profileColumns(['Name EN', 'Name SV'], [['Shoe', 'Sko']]),
      current
    );
    const brandGroup = draft.groups.find(group => group.entity_type === 'brand')!.code;
    expect(draft.attributes).toMatchObject([
      { code: 'name', existing: true, localizable: true, groups: [] },
      { code: 'name_2', existing: false, key_attribute: true, groups: [brandGroup] },
      { code: 'brand', type: 'entity_reference', config: { entity_types: ['brand'] } }
    ]);
    expect(draft.columns).toMatchObject([
      { attribute: 'name', locale: 'en' },
      { attribute: 'name', locale: 'sv' }
    ]);
  });

  it('preserves option mappings when generating a reference link with the same code', () => {
    const { draft } = draftFromAnswer(
      testAnswer({
        entity_types: [
          { code: 'product', label: 'Product', reference: false },
          { code: 'brand', label: 'Brand', reference: true }
        ],
        attributes: [proposed('brand', 'select')],
        columns: [column('Brand', 'brand')]
      }),
      profileColumns(['Brand'], [['Acme'], ['Other']]),
      empty
    );
    expect(draft.attributes).toMatchObject([
      { code: 'brand', type: 'select' },
      { code: 'name', type: 'text', key_attribute: true },
      { code: 'brand_2', type: 'entity_reference', config: { entity_types: ['brand'] } }
    ]);
    expect(draft.columns).toMatchObject([
      { attribute: 'brand', locale: null, value_map: { Acme: 'acme', Other: 'other' } }
    ]);
  });

  it('keeps an existing group that a new family includes', () => {
    const current = testModel();
    current.attribute_groups!.push({
      code: 'care',
      label: 'Care',
      scope: { kind: 'global' },
      sort_order: 5,
      sources: null
    });
    const { draft } = draftFromAnswer(
      testAnswer({
        families: [{ entity_type: 'product', code: 'shoes', label: 'Shoes' }],
        groups: [
          { code: 'care', label: 'Care', entity_type: 'product', families: ['shoes'] },
          { code: 'basics', label: 'Basics', entity_type: 'product', families: [] }
        ]
      }),
      [],
      current
    );
    expect(draft.groups).toEqual([
      { code: 'care', label: 'Care', existing: true, entity_type: 'product', families: ['shoes'] }
    ]);
  });

  it('suggests an import source when a column identifies the rows', () => {
    const { draft } = draftFromAnswer(
      testAnswer({
        main: { entity_type: 'product', identifier_column: 'SKU', identifier_system: 'ERP' }
      }),
      profileColumns(['SKU'], [['1']]),
      empty
    );
    expect(draft.import_source).toEqual({
      code: 'erp',
      name: 'ERP',
      match: { column: 'SKU', system: 'erp' },
      create: { entity_type: 'product', family: 'default' }
    });
  });

  it('refuses an answer without an entity type', () => {
    expect(() =>
      draftFromAnswer(testAnswer({ entity_types: [], main: {}, groups: [] }), [], empty)
    ).toThrow('no entity type');
  });
});

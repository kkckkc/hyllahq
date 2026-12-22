import { describe, expect, it } from 'vitest';
import { compileDraft } from './compileDraft';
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

  it('keeps values apart that share a shortened label', () => {
    const [first, second] = [`${'A'.repeat(200)}X`, `${'A'.repeat(200)}Y`];
    const short = Array.from({ length: 20 }, (_, index) => `Value ${index}`);
    const { draft } = draftFromAnswer(
      testAnswer({
        attributes: [proposed('material', 'select')],
        columns: [column('Material', 'material')],
        main: { entity_type: 'product', identifier_column: 'SKU', identifier_system: 'ERP' }
      }),
      profileColumns(
        ['SKU', 'Material'],
        [...short, first, second].map((value, index) => [`${index}`, value])
      ),
      testModel()
    );
    const { options } = draft.attributes[0]!.config as {
      options: { code: string; label: string }[];
    };
    const [one, other] = options.slice(-2);
    expect(one!.label).toBe(other!.label);
    expect(one!.code).not.toBe(other!.code);
    expect(draft.attributes[0]!.config).toEqual({ options });

    const { document, problems, unmapped } = compileDraft(testModel(), draft);
    expect(problems).toEqual([]);
    expect(unmapped).toEqual([]);
    expect(document.import_sources![0]!.columns).toMatchObject([
      { column: 'Material', value_map: { [first!]: one!.code, [second!]: other!.code } }
    ]);
  });

  it('maps values to their own options when their codes clash', () => {
    const { draft } = draftFromAnswer(
      testAnswer({
        attributes: [proposed('colour', 'select')],
        columns: [column('Colour', 'colour')]
      }),
      profileColumns(['Colour'], [['Red 2'], ['Red'], ['Red!'], ['red_2']]),
      empty
    );
    expect(draft.columns[0]!.value_map).toEqual({
      'Red 2': 'red_2',
      Red: 'red',
      'Red!': 'red_3',
      red_2: 'red_2_2'
    });
  });

  describe('with the options of an existing attribute', () => {
    const long = 'A'.repeat(200);
    const mapped = (
      options: { code: string; label: string; retired?: boolean }[],
      ...columns: string[][]
    ) => {
      const current = testModel();
      current.attributes!.push(testAttribute('colour', { type: 'select', config: { options } }));
      const names = columns.map((_, index) => `Colour ${index}`);
      const height = Math.max(...columns.map(values => values.length));
      const { draft, notes } = draftFromAnswer(
        testAnswer({
          attributes: [proposed('colour', 'select')],
          columns: names.map(name => column(name, 'colour'))
        }),
        profileColumns(
          names,
          Array.from({ length: height }, (_, row) => columns.map(values => values[row] ?? ''))
        ),
        current
      );
      expect(draft.attributes[0]!.existing).toBe(true);
      return { maps: draft.columns.map(c => c.value_map), notes };
    };

    it('matches labels and codes regardless of case, but not retired options', () => {
      const { maps, notes } = mapped(
        [
          { code: 'rd', label: 'Red' },
          { code: 'bl', label: 'Blue', retired: true }
        ],
        ['RED', 'Rd', 'Blue']
      );
      expect(maps).toEqual([{ RED: 'rd', Rd: 'rd' }]);
      expect(notes).toEqual(['colour has no option for: Blue']);
    });

    it('prefers the option with exactly the label', () => {
      const { maps, notes } = mapped(
        [
          { code: 'country', label: 'US' },
          { code: 'pronoun', label: 'us' }
        ],
        ['US', 'us', 'Us']
      );
      expect(maps).toEqual([{ US: 'country', us: 'pronoun' }]);
      expect(notes).toEqual(['colour has more than one possible match for: Us']);
    });

    it('does not guess between a label and a code', () => {
      const { maps, notes } = mapped(
        [
          { code: 'red', label: 'Crimson' },
          { code: 'scarlet', label: 'Red' }
        ],
        ['red', 'Red', 'Crimson']
      );
      expect(maps).toEqual([{ Red: 'scarlet', Crimson: 'red' }]);
      expect(notes).toEqual(['colour has more than one possible match for: red']);
    });

    it('does not guess between options with the same label', () => {
      const { maps, notes } = mapped(
        [
          { code: 'one', label: long },
          { code: 'two', label: long }
        ],
        [`${long}X`, long]
      );
      expect(maps).toEqual([{}]);
      expect(notes).toEqual([
        `colour has more than one possible match for: ${'A'.repeat(80)}…, ${'A'.repeat(80)}…`
      ]);
    });

    it('matches a shortened label only when one value of the file can be meant', () => {
      const options = [{ code: 'one', label: long }];
      expect(mapped(options, [`${long}X`]).maps).toEqual([{ [`${long}X`]: 'one' }]);
      expect(mapped(options, [`${long}X`, `${long}x`]).maps).toEqual([
        { [`${long}X`]: 'one', [`${long}x`]: 'one' }
      ]);
      expect(mapped(options, [`${long}X`, `${long}Y`]).maps).toEqual([{}]);
      expect(mapped(options, [`${long}X`, long]).maps).toEqual([{ [long]: 'one' }]);
      const apart = mapped(options, [`${long}X`], [`${long}Y`]);
      expect(apart.maps).toEqual([{}, {}]);
      expect(apart.notes).toHaveLength(2);
    });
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

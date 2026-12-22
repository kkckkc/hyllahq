import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { describe, expect, it } from 'vitest';
import { diffModel, reconcile } from '../modelTransfer/diffModel';
import { compileDraft } from './compileDraft';
import { testAttribute, testModel } from './testModel';

const draftOf = (overrides: Partial<ModelDraft> = {}): ModelDraft => ({
  entity_types: [{ code: 'product', label: 'Ignored', existing: true, reference: false }],
  families: [],
  groups: [
    { code: 'details', label: 'Details', existing: false, entity_type: 'product', families: [] }
  ],
  attributes: [attribute('weight', 'measurement', { family: 'weight', default_unit: 'kg' })],
  columns: [],
  import_source: null,
  ...overrides
});

const attribute = (
  code: string,
  type = 'text',
  config: Record<string, unknown> = {},
  overrides: Partial<ModelDraft['attributes'][number]> = {}
): ModelDraft['attributes'][number] => ({
  code,
  label: code,
  description: '',
  type,
  config,
  localizable: false,
  key_attribute: false,
  groups: ['details'],
  existing: false,
  ...overrides
});

const column = (
  name: string,
  target: string | null,
  samples: string[] = [],
  overrides: Partial<ModelDraft['columns'][number]> = {}
) => ({ column: name, attribute: target, locale: null, samples, value_map: null, ...overrides });

const changesOf = (draft: ModelDraft) => {
  const current = testModel();
  const { document } = compileDraft(current, draft);
  return diffModel(current, reconcile(current, document, false).document).map(
    ({ section, key, action, fields }) => [action, `${section}/${key}`, ...fields]
  );
};

describe('compileDraft', () => {
  it('only adds to the model, after what is there', () => {
    expect(changesOf(draftOf())).toEqual([
      ['add', 'attribute_groups/details'],
      ['add', 'attributes/weight'],
      ['change', 'entity_types/product', 'base_groups']
    ]);
    const { document } = compileDraft(testModel(), draftOf());
    expect(document.entity_types![0]).toMatchObject({
      label: 'Product',
      base_groups: ['basics', 'details']
    });
  });

  it('takes nothing but new groups from an existing attribute', () => {
    expect(
      changesOf(draftOf({ attributes: [attribute('name', 'number', {}, { existing: true })] }))
    ).toContainEqual(['change', 'attributes/name', 'groups']);
  });

  it('refuses codes that are taken, items that are gone and types of plugins', () => {
    const { problems } = compileDraft(
      testModel(),
      draftOf({
        entity_types: [{ code: 'product', label: 'P', existing: false, reference: false }],
        families: [{ entity_type: 'product', code: 'gone', label: 'Gone', existing: true }],
        groups: [
          { code: 'basics', label: 'B', existing: false, entity_type: 'product', families: [] },
          { code: 'a', label: 'A', existing: false, entity_type: 'dpp.passport', families: [] },
          { code: 'b', label: 'B', existing: false, entity_type: 'nothing', families: [] },
          { code: 'c', label: 'C', existing: false, entity_type: 'product', families: ['nope'] }
        ],
        attributes: [attribute('retired'), attribute('name')]
      })
    );
    expect(problems.map(problem => `${problem.section}/${problem.key}`)).toEqual([
      'entity_types/product',
      'families/product/gone',
      'attribute_groups/basics',
      'entity_types/dpp.passport',
      'attribute_groups/b',
      'attribute_groups/c',
      'attributes/retired',
      'attributes/name'
    ]);
  });

  it('maps the columns an import can read, and tells why not the others', () => {
    const { document, unmapped, problems } = compileDraft(
      testModel(),
      draftOf({
        attributes: [
          attribute('weight', 'measurement', { family: 'weight', default_unit: 'kg' }),
          attribute('width', 'measurement', { family: 'length', default_unit: 'cm' }),
          attribute('brand', 'entity_reference', { entity_types: ['product'], multiple: false }),
          attribute('colour', 'select', { options: [{ code: 'red', label: 'Red' }] }),
          attribute('stock', 'number', { decimals: 0 }),
          attribute('title', 'text', {}, { localizable: true })
        ],
        columns: [
          column('SKU', null),
          column('Weight', 'weight', ['1.5']),
          column('Width', 'width', ['12 cm']),
          column('Brand', 'brand', ['Nike']),
          column('Colour', 'colour', ['Red'], { value_map: { Red: 'red' } }),
          column('Stock', 'stock', ['many']),
          column('Title', 'title', ['Shoe']),
          column('Title SV', 'title', ['Sko'], { locale: 'sv' }),
          column('Titel', 'title', ['Sko'], { locale: 'sv' }),
          column('Notes', null)
        ],
        import_source: {
          code: 'erp',
          name: 'ERP',
          match: { column: 'SKU', system: 'erp' },
          create: { entity_type: 'product', family: 'default' }
        }
      })
    );
    expect(problems).toEqual([]);
    // The records the source creates get such identifiers
    expect(document.entity_types![0]!.identifier_types).toEqual([
      { code: 'erp', label: 'erp', format: 'text' }
    ]);
    expect(document.import_sources).toMatchObject([
      {
        columns: [
          { column: 'Width', attribute: 'width', locale: '*' },
          { column: 'Colour', attribute: 'colour', value_map: { Red: 'red' } },
          { column: 'Title SV', attribute: 'title', locale: 'sv' }
        ],
        create: { entity_type: 'product', family: 'default', catalogs: [] }
      }
    ]);
    expect(unmapped).toEqual([
      { column: 'Weight', reason: 'needs_unit' },
      { column: 'Brand', reason: 'reference' },
      { column: 'Stock', reason: 'values' },
      { column: 'Title', reason: 'no_locale' },
      { column: 'Titel', reason: 'duplicate' },
      { column: 'Notes', reason: 'no_attribute' }
    ]);
  });

  describe('with an import source that creates records', () => {
    const shoesDraft = (create: { entity_type: string; family: string } | null) =>
      draftOf({
        families: [{ entity_type: 'product', code: 'shoes', label: 'Shoes', existing: false }],
        groups: [
          {
            code: 'details',
            label: 'Details',
            existing: false,
            entity_type: 'product',
            families: []
          },
          {
            code: 'shoe_details',
            label: 'Shoe details',
            existing: false,
            entity_type: 'product',
            families: ['shoes']
          }
        ],
        attributes: [
          attribute('material'),
          attribute('colour', 'text', {}, { groups: ['shoe_details'] })
        ],
        columns: [
          column('SKU', null),
          column('Material', 'material', ['Leather']),
          column('Colour', 'colour', ['Red'])
        ],
        import_source: {
          code: 'erp',
          name: 'ERP',
          match: { column: 'SKU', system: 'erp' },
          create
        }
      });
    const compiled = (draft: ModelDraft, current = testModel()) => {
      const { document, unmapped, problems } = compileDraft(current, draft);
      return {
        mapped: document.import_sources?.flatMap(s => s.columns.map(c => c.column)),
        unmapped,
        problems
      };
    };

    it('leaves out attributes that the family of new records does not have', () => {
      expect(compiled(shoesDraft({ entity_type: 'product', family: 'default' }))).toEqual({
        mapped: ['Material'],
        unmapped: [{ column: 'Colour', reason: 'not_in_family' }],
        problems: []
      });
    });

    it('maps attributes of the family, and any when no records are created', () => {
      const all = { mapped: ['Material', 'Colour'], unmapped: [], problems: [] };
      expect(compiled(shoesDraft({ entity_type: 'product', family: 'shoes' }))).toEqual(all);
      expect(compiled(shoesDraft(null))).toEqual(all);
    });

    it('knows the default family that a new type gets', () => {
      const draft = shoesDraft({ entity_type: 'article', family: 'default' });
      draft.entity_types = [
        { code: 'article', label: 'Article', existing: false, reference: false }
      ];
      draft.families[0]!.entity_type = 'article';
      for (const group of draft.groups) group.entity_type = 'article';
      expect(compiled(draft)).toEqual({
        mapped: ['Material'],
        unmapped: [{ column: 'Colour', reason: 'not_in_family' }],
        problems: []
      });
    });

    it('counts the groups that the workspace already has', () => {
      const current = testModel();
      current.attribute_groups!.push({
        ...current.attribute_groups![0]!,
        code: 'shoe_details'
      });
      current.families!.push({
        ...current.families![0]!,
        code: 'shoes',
        groups: ['shoe_details']
      });
      current.attributes!.push(testAttribute('colour', { groups: ['shoe_details'] }));
      const draftFor = (family: string) => {
        const draft = shoesDraft({ entity_type: 'product', family });
        draft.families[0]!.existing = true;
        draft.groups = draft.groups.filter(group => group.code === 'details');
        draft.attributes[1] = attribute('colour', 'text', {}, { groups: [], existing: true });
        return draft;
      };
      expect(compiled(draftFor('shoes'), current).mapped).toEqual(['Material', 'Colour']);
      expect(compiled(draftFor('default'), current)).toEqual({
        mapped: ['Material'],
        unmapped: [{ column: 'Colour', reason: 'not_in_family' }],
        problems: []
      });
    });

    it('refuses a source of which the family has none of the attributes', () => {
      const draft = shoesDraft({ entity_type: 'product', family: 'default' });
      draft.columns = draft.columns.filter(({ column: name }) => name !== 'Material');
      const { unmapped, problems } = compiled(draft);
      expect(unmapped).toEqual([{ column: 'Colour', reason: 'not_in_family' }]);
      expect(problems).toEqual([
        {
          section: 'import_sources',
          key: 'erp',
          message: 'None of the columns can be imported'
        }
      ]);
    });
  });
});

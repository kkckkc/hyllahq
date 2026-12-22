import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { describe, expect, it } from 'vitest';
import { diffModel, reconcile } from '../modelTransfer/diffModel';
import { compileDraft } from './compileDraft';
import { testModel } from './testModel';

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
});

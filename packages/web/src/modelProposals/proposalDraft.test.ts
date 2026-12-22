import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { describe, expect, it } from 'vitest';
import {
  attributesByGroup,
  codeProblem,
  configureAttribute,
  includedDraft,
  itemKey,
  localizeColumn,
  renameItem,
  retypeAttribute,
  toggleItem
} from './proposalDraft';

const attribute = (
  code: string,
  groups: string[],
  overrides: Partial<ModelDraft['attributes'][number]> = {}
): ModelDraft['attributes'][number] => ({
  code,
  label: code,
  description: '',
  type: 'text',
  config: {},
  localizable: false,
  key_attribute: false,
  groups,
  existing: false,
  ...overrides
});

const column = (name: string, target: string, map: Record<string, string> | null = null) => ({
  column: name,
  attribute: target,
  locale: null,
  samples: [],
  value_map: map
});

const draft: ModelDraft = {
  entity_types: [
    { code: 'product', label: 'Product', existing: false, reference: false },
    { code: 'brand', label: 'Brand', existing: false, reference: true }
  ],
  families: [{ entity_type: 'product', code: 'shoes', label: 'Shoes', existing: false }],
  groups: [
    { code: 'basics', label: 'Basics', existing: false, entity_type: 'product', families: [] },
    { code: 'fit', label: 'Fit', existing: false, entity_type: 'product', families: ['shoes'] },
    { code: 'brand_info', label: 'Brand', existing: false, entity_type: 'brand', families: [] }
  ],
  attributes: [
    attribute('name', ['basics', 'brand_info']),
    attribute('width', ['fit']),
    attribute('maker', ['basics'], {
      type: 'entity_reference',
      config: { entity_types: ['brand'], multiple: false }
    }),
    attribute('colour', ['basics'], {
      type: 'select',
      config: {
        options: [
          { code: 'red', label: 'Red' },
          { code: 'blue', label: 'Blue' }
        ]
      }
    }),
    attribute('sku', [], { existing: true })
  ],
  columns: [
    column('Name', 'name'),
    column('Width', 'width'),
    column('Maker', 'maker'),
    column('Colour', 'colour', { Red: 'red', Blue: 'blue' }),
    column('SKU', 'sku')
  ],
  import_source: {
    code: 'erp',
    name: 'ERP',
    match: { column: 'SKU', system: 'erp' },
    create: { entity_type: 'product', family: 'shoes' }
  }
};
const without = (...keys: string[]) => includedDraft({ draft, excluded: new Set(keys) });

describe('includedDraft', () => {
  it('is the whole draft when nothing is left out', () => {
    expect(without()).toEqual(draft);
  });

  it('leaves out what depends on an entity type', () => {
    const result = without(itemKey('entity_types', 1));
    expect(result.groups.map(group => group.code)).toEqual(['basics', 'fit']);
    expect(result.attributes.map(a => a.code)).toEqual(['name', 'width', 'colour', 'sku']);
    expect(result.attributes[0]!.groups).toEqual(['basics']);
    expect(result.columns.map(c => c.attribute)).toEqual(['name', 'width', null, 'colour', 'sku']);
  });

  it('does not give the group of a family to all of them', () => {
    const result = without(itemKey('families', 0));
    expect(result.groups.map(group => group.code)).toEqual(['basics', 'brand_info']);
    expect(result.attributes.map(a => a.code)).not.toContain('width');
    expect(result.import_source!.create).toEqual({ entity_type: 'product', family: 'default' });
  });

  it('creates no records of a type that is left out', () => {
    expect(without(itemKey('entity_types', 0)).import_source!.create).toBeNull();
  });

  it('puts back what was left out', () => {
    const review = { draft, excluded: new Set<string>() };
    const toggled = toggleItem(review, 'attributes', 1, false);
    expect(includedDraft(toggled).attributes).toHaveLength(4);
    expect(includedDraft(toggleItem(toggled, 'attributes', 1, true))).toEqual(draft);
  });
});

describe('renameItem', () => {
  it('follows references', () => {
    const type = renameItem(draft, 'entity_types', 1, 'maker');
    expect(type.groups[2]!.entity_type).toBe('maker');
    expect(type.attributes[2]!.config).toMatchObject({ entity_types: ['maker'] });
    const main = renameItem(draft, 'entity_types', 0, 'article');
    expect(main.families[0]!.entity_type).toBe('article');
    expect(main.import_source!.create!.entity_type).toBe('article');

    const family = renameItem(draft, 'families', 0, 'footwear');
    expect(family.groups[1]!.families).toEqual(['footwear']);
    expect(family.import_source!.create!.family).toBe('footwear');

    expect(renameItem(draft, 'groups', 0, 'general').attributes[0]!.groups).toEqual([
      'general',
      'brand_info'
    ]);
    expect(renameItem(draft, 'attributes', 1, 'breadth').columns[1]!.attribute).toBe('breadth');
  });

  it('refuses codes that are not valid or used twice', () => {
    expect(codeProblem(draft, 'attributes', 1, 'Net weight')).toBe('invalid');
    expect(codeProblem(draft, 'attributes', 1, 'name')).toBe('taken');
    expect(codeProblem(draft, 'attributes', 1, 'width')).toBeNull();
  });
});

describe('settings', () => {
  it('starts a new type afresh', () => {
    const measured = retypeAttribute(draft, 3, 'measurement');
    expect(measured.attributes[3]).toMatchObject({
      type: 'measurement',
      config: { family: 'length', default_unit: 'cm' }
    });
    expect(measured.columns[3]!.value_map).toBeNull();
    expect(retypeAttribute(draft, 1, 'entity_reference').attributes[1]!.config).toEqual({
      entity_types: ['brand'],
      multiple: false
    });
  });

  it('keeps the values of options that get another code, and drops those of removed ones', () => {
    const changed = configureAttribute(draft, 3, { options: [{ code: 'rd', label: 'Red' }] });
    expect(changed.columns[3]!.value_map).toEqual({ Red: 'rd' });
  });

  it('follows options with the same label only when it is certain which is which', () => {
    const label = 'Long';
    const twins: ModelDraft = {
      ...draft,
      attributes: [
        attribute('material', ['basics'], {
          type: 'select',
          config: {
            options: [
              { code: 'one', label },
              { code: 'two', label }
            ]
          }
        })
      ],
      columns: [column('Material', 'material', { 'Long X': 'one', 'Long Y': 'two' })]
    };
    const mapWith = (...codes: string[]) =>
      configureAttribute(twins, 0, { options: codes.map(code => ({ code, label })) }).columns[0]!
        .value_map;
    expect(mapWith('one', 'second')).toEqual({ 'Long X': 'one', 'Long Y': 'second' });
    expect(mapWith('first', 'two')).toEqual({ 'Long X': 'first', 'Long Y': 'two' });
    expect(mapWith('first', 'second')).toEqual({});
    expect(mapWith('second')).toEqual({});
  });
});

describe('localizeColumn', () => {
  it('sets the language of one column', () => {
    const { columns } = localizeColumn(draft, 'Name', 'sv');
    expect(columns.map(c => c.locale)).toEqual(['sv', null, null, null, null]);
  });
});

describe('attributesByGroup', () => {
  it('lists each attribute once', () => {
    const { groups, unchanged } = attributesByGroup(draft);
    expect(groups.map(g => g.attributes.map(a => a.attribute.code))).toEqual([
      ['name', 'maker', 'colour'],
      ['width'],
      []
    ]);
    expect(unchanged.map(a => a.attribute.code)).toEqual(['sku']);
  });
});

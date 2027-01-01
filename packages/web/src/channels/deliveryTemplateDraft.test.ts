import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { describe, expect, it } from 'vitest';
import {
  brokenColumns,
  columnRow,
  columnRowsOf,
  type ExportField,
  exportFieldsOf,
  goneFields,
  moveColumn,
  shownTemplate,
  storedTemplate,
  suggestedColumns,
  templateOf,
  usesField,
  withAllFields,
  withoutLinkParts
} from './deliveryTemplateDraft';

const channel = {
  attribute_mappings: [{ attribute_id: '1', target_field: 'title' }],
  templates: [{ target_field: 'headline' }]
} as Channel;
const attributes = [
  { id: '1', code: 'name', label: 'Name', archived: false },
  { id: '2', code: 'shop.color', label: 'Color', archived: false },
  { id: '3', code: 'old', label: 'Old', archived: true }
] as Attribute[];

describe('delivery template draft', () => {
  it('lists the fields under the keys of the export', () => {
    expect(exportFieldsOf(channel, attributes).map(({ key, name }) => [key, name])).toEqual([
      ['headline', 'headline'],
      ['title', 'title'],
      ['2', 'shop_color']
    ]);
  });

  it('adds only the fields that have no column', () => {
    const rows = [columnRow({ name: 'Titel', field: 'title' })];
    expect(withAllFields(rows, exportFieldsOf(channel, attributes)).map(row => row.name)).toEqual([
      'Titel',
      'headline',
      'shop_color'
    ]);
  });

  it('keeps every kind of source through a round trip', () => {
    const template = [
      { name: 'a', source: { type: 'field' as const, field: 'title' } },
      { name: 'b', source: { type: 'text' as const, value: 'x' } },
      { name: 'c', source: { type: 'entity_id' as const } },
      { name: 'd', source: { type: 'level' as const } },
      { name: 'e', source: { type: 'template' as const, template: '{title}' } },
      {
        name: 'f',
        source: {
          type: 'template' as const,
          template: '{title}!',
          limit: { max: 9, unit: 'bytes' as const }
        }
      }
    ];
    expect(templateOf(columnRowsOf(template))).toEqual(template);
  });

  it('keeps the part of a link, and drops it for formats without them', () => {
    const source = { type: 'field' as const, field: 'title', part: 'url' as const };
    const rows = columnRowsOf([{ name: 'image', source }]);
    expect(templateOf(rows)).toEqual([{ name: 'image', source }]);
    expect(templateOf(withoutLinkParts(rows))).toEqual([
      { name: 'image', source: { type: 'field', field: 'title' } }
    ]);
  });

  it('tells which fields are links', () => {
    const links = [
      { id: '1', code: 'name', label: 'Name', type: 'asset_reference', archived: false },
      { id: '2', code: 'color', label: 'Color', type: 'entity_reference', archived: false },
      { id: '3', code: 'size', label: 'Size', type: 'text', archived: false }
    ] as Attribute[];
    expect(exportFieldsOf(channel, links).map(({ linksTo }) => linksTo)).toEqual([
      undefined,
      'asset',
      'record',
      undefined
    ]);
  });

  it('tells what each field is made from', () => {
    const named = {
      ...channel,
      templates: [{ target_field: 'headline', template: 'New: {name}' }]
    } as Channel;
    expect(exportFieldsOf(named, attributes).map(({ origin }) => origin)).toEqual([
      { type: 'template', template: 'New: {name}' },
      { type: 'mapping', attribute: 'Name', field: 'title' },
      { type: 'attribute', attribute: 'Color' }
    ]);
  });

  it('finds a field wherever a target names it', () => {
    const none = { output_template: null, validation_rules: [], amazon: null, fast_path: null };
    expect(usesField(none, 'title')).toBe(false);
    const column = { name: 'title', source: { type: 'field' as const, field: 'headline' } };
    expect(usesField({ ...none, output_template: [column] }, 'headline')).toBe(true);
    expect(usesField({ ...none, output_template: [column] }, 'title')).toBe(false);
    const made = {
      name: 'title',
      source: { type: 'template' as const, template: '{brand}[ {"Item name"}]' }
    };
    expect(usesField({ ...none, output_template: [made] }, 'Item name')).toBe(true);
    const rule = { field: 'title', of: 'column' as const, required: true };
    expect(usesField({ ...none, output_template: [made], validation_rules: [rule] }, 'title')).toBe(
      false
    );
    expect(usesField({ ...none, fast_path: { fields: [], key_fields: ['sku'] } }, 'sku')).toBe(
      true
    );
    expect(
      usesField({ ...none, validation_rules: [{ field: 'title', required: true }] }, 'title')
    ).toBe(true);
  });
});

describe('the template of a column', () => {
  const fields = exportFieldsOf(channel, attributes);

  it('is shown with the names of attributes, and saved with their ids', () => {
    const stored = '{title}[ - {"2"}]';
    expect(shownTemplate(stored, fields)).toBe('{title}[ - {shop_color}]');
    expect(storedTemplate('{title}[ - {shop_color}]', fields)).toBe(stored);
  });

  it('keeps the id where a name is that of another field', () => {
    const taken = [...fields, { ...fields[0]!, key: 'shop_color', name: 'shop_color' }];
    expect(shownTemplate('{"2"} {shop_color}', taken)).toBe('{"2"} {shop_color}');
    expect(storedTemplate('{"2"} {shop_color}', taken)).toBe('{"2"} {shop_color}');
  });

  it('is broken when the channel no longer has one of its fields', () => {
    const row = columnRow({ type: 'template', template: '{title}[ {gone}]' });
    expect(goneFields(row, fields)).toEqual(['gone']);
    expect(brokenColumns([row], fields)).toEqual([row]);
  });
});

describe('the columns of a file', () => {
  const field = (key: string, type: 'mapping' | 'attribute' = 'mapping'): ExportField => ({
    key,
    label: key,
    name: key,
    type: 'text',
    origin: type === 'mapping' ? { type, attribute: key, field: key } : { type, attribute: key }
  });
  const rows = [
    columnRow({ id: 'a', name: 'title', field: 'title' }),
    columnRow({ id: 'b', name: 'sale_price', field: 'gone' }),
    columnRow({ id: 'c', name: 'condition', type: 'text', value: 'new' })
  ];

  it('are broken when the channel no longer has their field', () => {
    expect(brokenColumns(rows, [field('title')]).map(({ id }) => id)).toEqual(['b']);
  });

  it('are suggested from the fields that the format knows and the file lacks', () => {
    const fields = [field('title'), field('brand'), field('condition'), field('own')];
    const names = ['title', 'brand', 'condition'];
    expect(suggestedColumns(rows, fields, names).map(({ key }) => key)).toEqual(['brand']);
  });

  it('are suggested from the named fields when the format has no names of its own', () => {
    const fields = [field('title'), field('brand'), field('weight', 'attribute')];
    expect(suggestedColumns(rows, fields, null).map(({ key }) => key)).toEqual(['brand']);
  });

  it('can be put in another order', () => {
    const order = (id: string, to: number) => moveColumn(rows, id, to).map(row => row.id);
    expect(order('c', 0)).toEqual(['c', 'a', 'b']);
    expect(order('a', 1)).toEqual(['b', 'a', 'c']);
    expect(order('none', 1)).toEqual(['a', 'b', 'c']);
  });

  it('keeps what a column has of the assets of a record', () => {
    const template = [
      {
        name: 'photos',
        source: { type: 'assets' as const, role: 'gallery', part: 'url' as const, rendition: 'web' }
      }
    ];
    expect(templateOf(columnRowsOf(template))).toEqual(template);
    expect(columnRowsOf(template)[0]).toMatchObject({ type: 'assets', part: null });
  });
});

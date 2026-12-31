import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Fill, SetFormat } from '@hyllahq/api-types/formatAttributes';
import { describe, expect, it } from 'vitest';
import {
  columnRow,
  type ColumnRow,
  type ExportField,
  templateOf
} from '../channels/deliveryTemplateDraft';
import {
  fillsOf,
  groupOf,
  layoutRows,
  missingAttributes,
  rowsForFormat,
  sourceOf,
  suggestedFields,
  withField,
  withoutBroken
} from './formatLayout';

const field = (key: string, name = key): ExportField => ({
  key,
  name,
  label: name,
  origin: { type: 'mapping', attribute: name, field: key }
});
const everything: ReadonlySet<Fill> = new Set<Fill>(['record_id', 'main_image', 'gpc_brick']);

const layoutOf = (
  format: SetFormat,
  columns: ColumnRow[] | null,
  fields: ExportField[],
  fills: ReadonlySet<Fill> | undefined = everything
) => ({ format, rows: layoutRows(format, columns, fields), fields, fills });

const rowOf = (rows: readonly ColumnRow[], name: string) => rows.find(row => row.name === name)!;

describe('the rows of a layout', () => {
  it('start with what is required, and choose the fields the format knows', () => {
    const rows = layoutRows('google_xml', null, [field('title'), field('brand'), field('own')]);
    expect(rows.map(({ name, type }) => [name, type])).toEqual([
      ...[
        ...['id', 'title', 'description', 'link', 'image_link', 'availability', 'price'],
        'availability_date',
        ...['additional_image_link', 'item_group_id', 'variant_option', 'google_product_category']
      ].map(name => [name, 'automatic']),
      ['brand', 'field']
    ]);
    expect(rows.map(({ id }) => id)).toEqual(
      layoutRows('google_xml', null, [field('title'), field('brand')]).map(({ id }) => id)
    );
  });

  it('keep the order of a saved layout within each kind, and tell what it does not send', () => {
    const columns = [
      columnRow({ name: 'color', field: 'color' }),
      columnRow({ name: 'price', field: 'cost' }),
      columnRow({ name: 'title', field: 'name' }),
      columnRow({ name: 'brand', type: 'text', value: 'Acme' })
    ];
    const layout = layoutOf('google_xml', columns, [field('description')]);
    expect(layout.rows.slice(0, 3).map(({ name }) => name)).toEqual(['price', 'title', 'id']);
    expect(layout.rows.slice(-2).map(({ name }) => name)).toEqual(['color', 'brand']);
    // The channel has the field, but it is not in the layout
    expect(rowOf(layout.rows, 'description').type).toBe('none');
    expect(missingAttributes(layout)).toContain('description');
    expect(templateOf(layout.rows).map(({ name }) => name)).toEqual([
      'price',
      'title',
      'color',
      'brand'
    ]);
    // Showing them again changes nothing
    expect(layoutRows('google_xml', layout.rows, [])).toEqual(layout.rows);
  });
});

describe('where the values come from', () => {
  it('is the field with the name, or else what is filled in', () => {
    const layout = layoutOf('google_xml', null, [field('id'), field('title')]);
    const of = (name: string) => sourceOf(layout, rowOf(layout.rows, name));
    expect(of('id')).toMatchObject({ type: 'field', field: { key: 'id' } });
    expect(of('image_link')).toEqual({ type: 'fill', fill: 'main_image' });
    expect(of('price')).toEqual({ type: 'missing' });
    expect(missingAttributes(layout)).toEqual(['description', 'link', 'availability', 'price']);
  });

  it('is nothing for images that have no links', () => {
    const layout = layoutOf('google_xml', null, [], new Set<Fill>(['record_id']));
    expect(missingAttributes(layout)).toContain('image_link');
    expect(missingAttributes({ ...layout, fills: undefined })).toBeUndefined();
  });

  it('is nothing for an empty text or a field that is gone', () => {
    const layout = layoutOf(
      'google_xml',
      [
        columnRow({ name: 'title', field: 'gone' }),
        columnRow({ name: 'link', type: 'text', value: ' ' }),
        columnRow({ name: 'price', type: 'text', value: '1 SEK' })
      ],
      []
    );
    expect(missingAttributes(layout)).toEqual(['title', 'description', 'link', 'availability']);
  });

  it('is the category before the field that was chosen for a GPC brick', () => {
    const layout = layoutOf('gdsn_xml', null, [field('gpc_brick')]);
    const brick = rowOf(layout.rows, 'gpc_brick');
    expect(sourceOf(layout, brick)).toEqual({ type: 'fill', fill: 'gpc_brick' });
    expect(sourceOf({ ...layout, fills: new Set() }, brick).type).toBe('field');
  });

  it('is the parts of an attribute that has columns for them', () => {
    const layout = layoutOf(
      'google_xml',
      [
        columnRow({ name: 'price', type: 'automatic' }),
        columnRow({ name: 'price.amount', field: 'cost' })
      ],
      [field('cost')]
    );
    expect(sourceOf(layout, rowOf(layout.rows, 'price'))).toEqual({ type: 'parts' });
    // A name cannot hold a value and its parts
    expect(templateOf(layout.rows).map(({ name }) => name)).toEqual(['price.amount']);
  });

  it('counts either way of giving a price once', () => {
    const lacks = (...names: string[]) =>
      missingAttributes(
        layoutOf('bmecat_xml', null, [
          ...['supplier_aid', 'description_short', 'order_unit', ...names].map(name => field(name))
        ])
      );
    expect(lacks()).toEqual(['price']);
    expect(lacks('price')).toEqual([]);
    expect(lacks('price_amount')).toEqual(['price_currency']);
    expect(lacks('price_amount', 'price_currency')).toEqual([]);
  });

  it('leaves out what only some products need', () => {
    const layout = layoutOf('google_xml', null, []);
    expect(groupOf('google_xml', 'availability_date')).toBe('sometimes');
    expect(sourceOf(layout, rowOf(layout.rows, 'availability_date')).type).toBe('missing');
    expect(missingAttributes(layout)).not.toContain('availability_date');
  });
});

describe('what the channel fills in', () => {
  const channel = {
    category_trees: [
      { tree_code: 'shop', role: 'navigation' },
      { tree_code: 'own', role: 'classification' },
      { tree_code: 'products', role: 'classification' }
    ]
  } as Channel;
  const none = { public_images: false, renditions: [] };

  it('is the category of the taxonomy it classifies by', () => {
    const fills = fillsOf(channel, none, [
      { code: 'shop', source: 'gpc' },
      { code: 'own', source: null },
      { code: 'products', source: 'google' }
    ]);
    expect(fills.has('google_category')).toBe(true);
    expect(fills.has('channel_category')).toBe(true);
    expect(fills.has('gpc_brick')).toBe(false);
  });

  it('is its images once they have public links and a rendition', () => {
    const renditions = [{ code: 'large' }] as never;
    expect(fillsOf(channel, { public_images: true, renditions }, []).has('main_image')).toBe(true);
    expect(fillsOf(channel, { public_images: true, renditions: [] }, []).has('main_image')).toBe(
      false
    );
    expect(fillsOf(channel, { public_images: false, renditions }, []).has('main_image')).toBe(
      false
    );
  });
});

describe('changes to a layout', () => {
  it('suggest a field by its code, for the row that has its name', () => {
    const fields = [field('title'), field('a1', 'price'), field('a2', 'brand'), field('a3', 'own')];
    const rows = layoutRows('google_xml', null, fields);
    const suggested = suggestedFields('google_xml', rows, fields);
    expect(suggested.map(({ key }) => key)).toEqual(['a1', 'a2']);
    const chosen = suggested.reduce(withField, rows);
    expect(chosen).toHaveLength(rows.length + 1);
    expect(rowOf(chosen, 'price')).toMatchObject({ type: 'field', field: 'a1' });
    expect(suggestedFields('google_xml', chosen, fields)).toEqual([]);
  });

  it('let go of a field that is gone, and remove only what is optional', () => {
    const rows = [
      columnRow({ name: 'title', field: 'gone' }),
      columnRow({ name: 'brand', field: 'gone' })
    ];
    expect(withoutBroken('google_xml', rows, rows)).toMatchObject([
      { name: 'title', type: 'automatic', field: '' }
    ]);
    expect(withoutBroken('csv', rows, rows)).toEqual([]);
  });

  it('leave a layout that says nothing in another format to that format', () => {
    const rows = layoutRows('google_xml', null, []);
    expect(rowsForFormat(rows, 'csv')).toBeNull();
    expect(rowsForFormat(rows, 'openai_jsonl')?.map(({ name }) => name)).toEqual([
      'title',
      'description',
      'availability',
      'price'
    ]);
  });
});

import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import { describe, expect, it } from 'vitest';
import type { ChannelAttributeMapping, ChannelTemplate } from '../locales/db/localesDatabase';
import { shapeForChannel, type ShapedAttribute } from './channelTransform';

const prices = [
  { amount: '10.00', currency: 'SEK' },
  { amount: '1.00', currency: 'EUR' }
];

const mapping = (
  attribute_id: string,
  settings: Partial<ChannelAttributeMapping> = {}
): ChannelAttributeMapping => ({
  ...NO_MAPPING_SETTINGS,
  attribute_id,
  target_field: attribute_id,
  ...settings
});

const channel = ({
  currencies = [],
  mappings = [],
  templates = []
}: {
  currencies?: string[];
  mappings?: ChannelAttributeMapping[];
  templates?: ChannelTemplate[];
} = {}) => ({ currency_codes: currencies, attribute_mappings: mappings, templates });

const attributes = (...list: [id: string, type: string, config?: unknown][]) =>
  new Map<string, ShapedAttribute>(
    list.map(([id, type, config = {}]) => [id, { code: id, type, config }])
  );

const options = [
  { code: 'red', label: 'Red' },
  { code: 'blue', label: 'Blue' }
];

describe('shapeForChannel', () => {
  it('keys mapped attributes by the channel field name and leaves the rest', () => {
    const shaped = shapeForChannel(
      { brand: 'Acme', color: 'red' },
      channel({ mappings: [mapping('brand', { target_field: 'maker' })] }),
      new Map()
    );
    expect(shaped).toEqual({ maker: 'Acme', color: 'red' });
  });

  it('limits prices to the channel currencies, and keeps all when it lists none', () => {
    const types = attributes(['price', 'price']);
    expect(shapeForChannel({ price: prices }, channel({ currencies: ['SEK'] }), types)).toEqual({
      price: [{ amount: '10.00', currency: 'SEK' }]
    });
    expect(shapeForChannel({ tags: prices }, channel({ currencies: ['SEK'] }), types)).toEqual({
      tags: prices
    });
    expect(shapeForChannel({ price: prices }, channel(), types)).toEqual({ price: prices });
  });

  it('converts measurements and rounds them', () => {
    const types = attributes(
      ['length', 'measurement', { family: 'length' }],
      ['heat', 'measurement', { family: 'temperature' }]
    );
    const shaped = shapeForChannel(
      { length: { amount: 10, unit: 'cm' }, heat: { amount: 100, unit: 'C' } },
      channel({
        mappings: [mapping('length', { unit: 'in', decimals: 2 }), mapping('heat', { unit: 'F' })]
      }),
      types
    );
    expect(shaped).toEqual({
      length: { amount: 3.94, unit: 'in' },
      heat: { amount: 212, unit: 'F' }
    });
  });

  it('leaves settings that no longer fit the attribute alone', () => {
    expect(
      shapeForChannel(
        { length: 10 },
        channel({ mappings: [mapping('length', { unit: 'in', value_map: { '10': 'ten' } })] }),
        attributes(['length', 'number'])
      )
    ).toEqual({ length: 10 });
  });

  it('replaces values, with the overrides of the locale or one it falls back to first', () => {
    const color = mapping('color', {
      value_map: { red: 'Crimson', blue: 'Navy' },
      locale_value_maps: { sv: { red: 'Röd' } }
    });
    const stock = mapping('stock', { value_map: { true: 'in stock' } });
    const types = attributes(['color', 'multi_select', { options }], ['stock', 'boolean']);
    const values = { color: ['red', 'blue', 'green'], stock: true };
    const shaped = channel({ mappings: [color, stock] });
    expect(shapeForChannel(values, shaped, types)).toEqual({
      color: ['Crimson', 'Navy', 'green'],
      stock: 'in stock'
    });
    expect(shapeForChannel(values, shaped, types, ['sv-FI', 'sv'])).toMatchObject({
      color: ['Röd', 'Navy', 'green']
    });
  });

  it('fills templates from labels, mapped values and converted measurements', () => {
    const types = attributes(
      ['brand', 'text'],
      ['color', 'select', { options }],
      ['sizes', 'multi_select', { options }],
      ['length', 'measurement', { family: 'length' }],
      ['info', 'rich_text'],
      ['price', 'price']
    );
    const shaped = shapeForChannel(
      {
        brand: 'Acme',
        color: 'red',
        sizes: ['red', 'blue'],
        length: { amount: 1, unit: 'm' },
        info: '<p>Soft <b>cotton</b></p>',
        price: prices
      },
      channel({
        currencies: ['SEK'],
        mappings: [
          mapping('length', { unit: 'cm' }),
          mapping('sizes', { value_map: { blue: 'Navy' } })
        ],
        templates: [
          {
            target_field: 'title',
            template: '{brand} {color}[ - {missing}], {sizes}, {length}, {price}',
            locale_templates: { sv: '{color} från {brand}' }
          },
          { target_field: 'body', template: '{info}', locale_templates: {} }
        ]
      }),
      types
    );
    expect(shaped['title']).toBe('Acme Red, Red, Navy, 100 cm, 10.00 SEK');
    expect(shaped['body']).toBe('Soft cotton');
  });

  it('picks the template of the locale, and leaves out a field with nothing in it', () => {
    const templates = [
      { target_field: 'brand', template: '{missing}', locale_templates: { sv: 'Av {brand}' } }
    ];
    const types = attributes(['brand', 'text']);
    expect(shapeForChannel({ brand: 'Acme' }, channel({ templates }), types)).toEqual({});
    expect(shapeForChannel({ brand: 'Acme' }, channel({ templates }), types, ['sv'])).toEqual({
      brand: 'Av Acme'
    });
  });
});

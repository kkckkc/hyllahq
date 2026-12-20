import type { AmazonSettings } from '@hyllahq/api-types/amazon';
import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../../variants/flattenExport';
import { buildListing, channelFieldOf, mappingOf } from './amazonItem';
import { validateAttributes } from './amazonSchema';
import { LUGGAGE_SCHEMA } from './testing/fakeSpApi';

const column = (attribute: string, field: string) => ({
  attribute,
  source: { type: 'field' as const, field }
});

const mapping = {
  product_type: 'LUGGAGE',
  browse_nodes: ['42'],
  variation_theme: null,
  columns: [column('item_name', 'name'), column('item_weight', 'weight')]
};

const settings: AmazonSettings = {
  marketplace_id: 'A1PA6795UKMFR9',
  seller_id: 'S',
  client_id: 'c',
  sku_field: null,
  price_field: 'price',
  stock_field: 'stock',
  product_types: [mapping, { ...mapping, product_type: 'OTHER', browse_nodes: [] }]
};

const entity: ExportedEntity = {
  entity_id: 'e',
  level: 0,
  values: {
    name: 'Bag',
    weight: { amount: 2, unit: 'kg' },
    price: [
      { amount: '12.00', currency: 'SEK' },
      { amount: '1.50', currency: 'EUR' }
    ],
    stock: -3
  },
  category: { tree_code: 't', source: 'amazon', external_id: '42', path: ['Bags'] },
  images: ['/a.jpg']
};

const build = () =>
  buildListing({
    entity,
    mapping,
    schema: LUGGAGE_SCHEMA,
    settings,
    role: { kind: 'single' },
    publicAppUrl: 'https://pim.example'
  });

describe('Amazon listings', () => {
  it('wraps values as the schema asks, with browse node, price and stock', () => {
    expect(build()).toEqual({
      content: {
        item_name: [{ value: 'Bag', marketplace_id: 'A1PA6795UKMFR9', language_tag: 'de_DE' }],
        item_weight: [{ value: 2, unit: 'kilograms', marketplace_id: 'A1PA6795UKMFR9' }],
        recommended_browse_nodes: [{ value: '42', marketplace_id: 'A1PA6795UKMFR9' }]
      },
      offer: {
        purchasable_offer: [
          {
            marketplace_id: 'A1PA6795UKMFR9',
            currency: 'EUR',
            our_price: [{ schedule: [{ value_with_tax: 1.5 }] }]
          }
        ],
        fulfillment_availability: [{ fulfillment_channel_code: 'DEFAULT', quantity: 0 }]
      }
    });
  });

  it('takes the product type of the browse node, else the default', () => {
    expect(mappingOf(settings, entity)?.product_type).toBe('LUGGAGE');
    expect(mappingOf(settings, { ...entity, category: undefined })?.product_type).toBe('OTHER');
  });

  it('reports what the schema refuses by the channel field', () => {
    expect(
      validateAttributes(
        LUGGAGE_SCHEMA,
        'e',
        { item_weight: [{ value: 'heavy', unit: 'stone' }] },
        channelFieldOf(settings, mapping)
      )
    ).toEqual([
      { entity_id: 'e', field: 'name', reason: { code: 'required' } },
      { entity_id: 'e', field: 'weight', reason: { code: 'type', expected: 'number' } },
      { entity_id: 'e', field: 'weight', reason: { code: 'allowed_values' } }
    ]);
  });
});

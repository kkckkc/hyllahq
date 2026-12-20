import { describe, expect, it } from 'vitest';
import { amazonDraftOf, amazonSettingsOf } from './amazonDraft';

describe('Amazon draft', () => {
  it('gives back the settings it was made from', () => {
    const settings = {
      marketplace_id: 'A1PA6795UKMFR9',
      seller_id: 'S1',
      client_id: 'client',
      sku_field: null,
      price_field: 'price',
      stock_field: null,
      product_types: [
        {
          product_type: 'LUGGAGE',
          browse_nodes: ['1', '2'],
          variation_theme: 'COLOR',
          columns: [{ attribute: 'item_name', source: { type: 'field' as const, field: 'name' } }]
        }
      ]
    };
    expect(amazonSettingsOf(amazonDraftOf(settings))).toEqual(settings);
  });
});

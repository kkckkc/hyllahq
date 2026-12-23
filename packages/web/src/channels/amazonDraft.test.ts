import { describe, expect, it } from 'vitest';
import { amazonDraftOf, amazonSettingsOf, fastPathWithin, offerFieldsOf } from './amazonDraft';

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

  it('keeps a fast path to the price and stock fields', () => {
    const draft = { ...amazonDraftOf(null), priceField: 'price', stockField: 'stock' };
    expect(offerFieldsOf(draft)).toEqual(['price', 'stock']);
    expect(offerFieldsOf({ ...draft, priceField: '' })).toEqual(['stock']);
    const fastPath = { fields: ['cost', 'stock'], key_fields: ['sku'] };
    expect(fastPathWithin(fastPath, ['price', 'stock'])).toEqual({
      fields: ['stock'],
      key_fields: []
    });
    expect(fastPathWithin(fastPath, undefined)).toBe(fastPath);
  });
});

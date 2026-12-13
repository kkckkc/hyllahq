import { describe, expect, it } from 'vitest';
import { shapeForChannel } from './flattenExport';

const prices = [
  { amount: '10.00', currency: 'SEK' },
  { amount: '1.00', currency: 'EUR' }
];

describe('shapeForChannel', () => {
  it('keys mapped attributes by the channel field name and leaves the rest', () => {
    const shaped = shapeForChannel(
      { brand: 'Acme', color: 'red' },
      {
        currency_codes: [],
        attribute_mappings: [{ attribute_id: 'brand', target_field: 'maker' }]
      },
      new Map()
    );
    expect(shaped).toEqual({ maker: 'Acme', color: 'red' });
  });

  it('limits prices to the channel currencies', () => {
    const channel = { currency_codes: ['SEK'], attribute_mappings: [] };
    expect(shapeForChannel({ price: prices }, channel, new Map([['price', 'price']]))).toEqual({
      price: [{ amount: '10.00', currency: 'SEK' }]
    });
    // Values of other attributes are not touched
    expect(shapeForChannel({ tags: prices }, channel, new Map([['price', 'price']]))).toEqual({
      tags: prices
    });
  });

  it('keeps every currency when the channel lists none', () => {
    expect(
      shapeForChannel(
        { price: prices },
        { currency_codes: [], attribute_mappings: [] },
        new Map([['price', 'price']])
      )
    ).toEqual({ price: prices });
  });
});

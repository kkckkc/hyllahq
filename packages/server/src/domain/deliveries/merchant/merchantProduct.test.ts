import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../../variants/flattenExport';
import { feedNameOf, merchantProduct, priceOf } from './merchantProduct';

const settings = { content_language: 'sv', feed_label: 'SE' };

const entity = (
  values: Record<string, unknown>,
  extra: Partial<ExportedEntity> = {}
): ExportedEntity => ({ entity_id: 'p1', level: 0, values, ...extra });

describe('feedNameOf', () => {
  it('finds the name of the feed however Google writes the attribute', () => {
    for (const [written, name] of [
      ['imageLink', 'image_link'],
      ['image link', 'image_link'],
      ['productAttributes.gtins', 'gtin'],
      ['n:price', 'price'],
      ['shippingWeight', 'shipping_weight']
    ] as const) {
      expect(feedNameOf(written)).toBe(name);
    }
  });
});

describe('priceOf', () => {
  it('writes the amount in micros, without rounding through a float', () => {
    expect(priceOf('199.00 SEK')).toEqual({ amountMicros: '199000000', currencyCode: 'SEK' });
    expect(priceOf('0.1 EUR')).toEqual({ amountMicros: '100000', currencyCode: 'EUR' });
    expect(priceOf('19.999999 EUR')).toEqual({ amountMicros: '19999999', currencyCode: 'EUR' });
    expect(priceOf('0.00 EUR')).toEqual({ amountMicros: '0', currencyCode: 'EUR' });
  });

  it('refuses what is not a price', () => {
    expect(priceOf('free')).toBeUndefined();
  });
});

describe('merchantProduct', () => {
  it('maps the attributes of the feed to those of the API', () => {
    const product = merchantProduct(
      entity(
        {
          title: 'Suitcase',
          description: 'Big',
          link: 'https://shop.example/p1',
          availability: 'in_stock',
          condition: 'new',
          price: [{ amount: '199', currency: 'SEK' }],
          sale_price: [{ amount: '149.5', currency: 'SEK' }],
          brand: 'Hylla',
          gtin: ['7350000000001'],
          size: 'L',
          identifier_exists: true,
          custom_label_0: 'summer',
          unknown_attribute: 'left out'
        },
        { images: ['/images/p1.jpg', '/images/p1-b.jpg'], group_id: 'g1' }
      ),
      null,
      settings,
      'https://hylla.example'
    );
    expect(product).toEqual({
      offerId: 'p1',
      contentLanguage: 'sv',
      feedLabel: 'SE',
      productAttributes: {
        title: 'Suitcase',
        description: 'Big',
        link: 'https://shop.example/p1',
        availability: 'IN_STOCK',
        condition: 'NEW',
        price: { amountMicros: '199000000', currencyCode: 'SEK' },
        salePrice: { amountMicros: '149500000', currencyCode: 'SEK' },
        brand: 'Hylla',
        gtins: ['7350000000001'],
        sizes: ['L'],
        identifierExists: true,
        customLabel0: 'summer',
        imageLink: 'https://hylla.example/images/p1.jpg',
        additionalImageLinks: ['https://hylla.example/images/p1-b.jpg'],
        itemGroupId: 'g1'
      }
    });
  });

  it('leaves out a date it cannot read and a price without a currency', () => {
    const { productAttributes } = merchantProduct(
      entity({ availability_date: 'soon', price: '10' }),
      null,
      settings,
      ''
    );
    expect(productAttributes).not.toHaveProperty('availabilityDate');
    expect(productAttributes).not.toHaveProperty('price');
  });
});

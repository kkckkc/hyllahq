import { structuredDataSchema } from '@hyllahq/api-types/structuredData';
import { describe, expect, it } from 'vitest';
import { toStructuredData } from './structuredData';

const source = (
  entity_id: string,
  values: Record<string, unknown>,
  axes: string[] = [],
  images: string[] = []
) => ({ entity_id, values, axes, images });

describe('product structured data', () => {
  it('uses mapped product fields and prices in the channel currency', () => {
    const root = source('chair', {
      name: 'Chair',
      description: '<p>A comfortable chair.</p>',
      sku: 'CH-1',
      gtin: '98766051104214',
      mpn: 'AB1',
      brand: 'Acme',
      url: 'https://shop.example/chair',
      image: ['https://shop.example/chair.jpg', 'invalid'],
      material: ['oak', 'wool'],
      price: [
        { amount: '29.90', currency: 'EUR' },
        { amount: '340', currency: 'SEK' },
        { amount: '-1', currency: 'EUR' }
      ],
      availability: 'in_stock',
      condition: 'new',
      ignored: 'unmapped'
    });
    const result = structuredDataSchema.parse(toStructuredData(root, [root], ['EUR']));
    expect(result).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Chair',
      description: 'A comfortable chair.',
      sku: 'CH-1',
      gtin: '98766051104214',
      mpn: 'AB1',
      brand: { '@type': 'Brand', name: 'Acme' },
      image: ['https://shop.example/chair.jpg'],
      material: ['oak', 'wool'],
      offers: [
        {
          '@type': 'Offer',
          price: '29.90',
          priceCurrency: 'EUR',
          url: 'https://shop.example/chair',
          availability: 'https://schema.org/InStock',
          itemCondition: 'https://schema.org/NewCondition'
        }
      ]
    });
    expect(result).not.toHaveProperty('ignored');
  });

  it('omits malformed optional values and uses public images and a stable SKU', () => {
    const root = source(
      'chair',
      {
        name: 'Chair',
        url: 'javascript:alert(1)',
        gtin: '12345678',
        brand: 123,
        image: 'relative/path',
        price: 'not a price',
        availability: 'unknown'
      },
      [],
      ['https://pim.example/image.jpg']
    );
    const result = toStructuredData(root, [root], []);
    expect(result).toMatchObject({
      '@type': 'Product',
      sku: 'chair',
      image: ['https://pim.example/image.jpg']
    });
    expect(result.url).toBeUndefined();
    expect(result.brand).toBeUndefined();
    expect(result).toHaveProperty('gtin', undefined);
    expect(result).toHaveProperty('offers', undefined);
    expect(structuredDataSchema.safeParse(result).success).toBe(true);
    const unnamed = source('chair', { name: '  ' });
    expect(() => toStructuredData(unnamed, [unnamed], [])).toThrow('Missing name');
  });

  it('groups exported variants by their mapped axes, including custom dimensions', () => {
    const root = source('chair', { name: 'Chair' });
    const small = source(
      'small',
      {
        name: 'Small chair',
        color: 'Red',
        size: 'S',
        finish: 'Matte',
        price: '29.90 EUR',
        availability: 'https://schema.org/PreOrder'
      },
      ['color', 'size', 'finish', 'hidden']
    );
    const large = source('large', { name: 'Large chair', color: 'Red', size: 42 }, [
      'color',
      'size'
    ]);
    const result = structuredDataSchema.parse(toStructuredData(root, [small, large], []));
    expect(result).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      productGroupID: 'chair',
      name: 'Chair',
      variesBy: ['https://schema.org/color', 'https://schema.org/size', 'finish'],
      hasVariant: [
        {
          '@type': 'Product',
          sku: 'small',
          color: 'Red',
          size: 'S',
          additionalProperty: [{ '@type': 'PropertyValue', name: 'finish', value: 'Matte' }],
          offers: [
            {
              '@type': 'Offer',
              price: '29.90',
              priceCurrency: 'EUR',
              availability: 'https://schema.org/PreOrder'
            }
          ]
        },
        { '@type': 'Product', sku: 'large', color: 'Red', size: '42' }
      ]
    });
  });
});

import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../variants/flattenExport';
import { checkDelivery } from './deliveryValidation';
import { openAiItem, toOpenAiJsonl, validateOpenAiFeed } from './openaiFeed';

const values = {
  title: 'Chair',
  description: 'A chair',
  url: 'https://shop.example/chair',
  brand: 'Acme',
  seller_name: 'Acme Store',
  availability: 'in_stock',
  price: [{ amount: '12', currency: 'USD' }],
  target_countries: 'US',
  store_country: 'US'
};
const product = (
  overrides: Partial<ExportedEntity> = {},
  changed: Record<string, unknown> = {}
): ExportedEntity => ({
  entity_id: 'a',
  level: 0,
  values: { ...values, ...changed },
  images: ['/api/public/images/default/one.jpg'],
  ...overrides
});

const problems = (changed: Record<string, unknown>, overrides: Partial<ExportedEntity> = {}) =>
  validateOpenAiFeed([product(overrides, changed)], null).map(({ field, reason }) => [
    field,
    reason.code
  ]);

describe('openAiItem', () => {
  it('writes the fields of the schema in their JSON types', () => {
    const item = openAiItem(
      product(
        {},
        {
          internal_note: 'secret',
          availability: 'preorder',
          target_countries: 'US, CA',
          is_eligible_search: false,
          review_count: 4,
          weight: { amount: 1.5, unit: 'kg' },
          length: { amount: 2, unit: 'cm' },
          width: { amount: 3, unit: 'cm' }
        }
      ),
      null
    );
    expect(item).toMatchObject({
      item_id: 'a',
      availability: 'pre_order',
      price: '12.00 USD',
      target_countries: ['US', 'CA'],
      is_eligible_search: false,
      review_count: 4,
      weight: '1.5',
      item_weight_unit: 'kg',
      length: '2',
      width: '3',
      dimensions_unit: 'cm'
    });
    expect(item).not.toHaveProperty('internal_note');
    expect(item).not.toHaveProperty('group_id');
    expect(item).not.toHaveProperty('listing_has_variations');
  });

  it('describes a variant and fills in the images and the category', () => {
    const item = openAiItem(
      product({
        group_id: 'root',
        options: [{ name: 'Colour', value: 'Red' }],
        images: ['/1.jpg', '/2.jpg'],
        category: { tree_code: 't', source: 'google', external_id: '1', path: ['Home', 'Chairs'] }
      }),
      null
    );
    expect(item).toMatchObject({
      group_id: 'root',
      listing_has_variations: true,
      variant_dict: { Colour: 'Red' },
      image_url: '/1.jpg',
      additional_image_urls: ['/2.jpg'],
      product_category: 'Home > Chairs'
    });
  });

  it('takes its values from a layout', () => {
    const item = openAiItem(product({ values: { name: 'Chair', colour: 'Red' } }), [
      { name: 'title', source: { type: 'field', field: 'name' } },
      { name: 'store_country', source: { type: 'text', value: 'US' } },
      { name: 'variant_dict.Colour', source: { type: 'field', field: 'colour' } }
    ]);
    expect(item).toMatchObject({
      title: 'Chair',
      store_country: 'US',
      variant_dict: { Colour: 'Red' }
    });
  });
});

describe('validateOpenAiFeed', () => {
  it('takes a complete product', () => {
    expect(problems({})).toEqual([]);
  });

  it('reports what is missing', () => {
    expect(problems({ brand: '', is_eligible_checkout: true }, { images: [] })).toEqual([
      ['brand', 'required'],
      ['image_url', 'required'],
      ['seller_privacy_policy', 'required'],
      ['seller_tos', 'required']
    ]);
  });

  it('reports values the schema does not take', () => {
    expect(
      problems({
        availability: 'soon',
        url: '/chair',
        sale_price: { amount: '12', currency: 'USD' },
        gtin: '4006381333932',
        review_count: 'many',
        is_digital: 'maybe'
      })
    ).toEqual([
      ['url', 'format'],
      ['availability', 'allowed_values'],
      ['review_count', 'format'],
      ['is_digital', 'format'],
      ['sale_price', 'format'],
      ['gtin', 'format']
    ]);
    expect(
      problems({ gtin: '4006381333931', sale_price: { amount: '9', currency: 'USD' } })
    ).toEqual([]);
  });

  it('reports ids used twice, also through the delivery check', () => {
    const entities = [product(), product()];
    expect(validateOpenAiFeed(entities, null)).toEqual([
      { entity_id: 'a', field: 'item_id', reason: { code: 'duplicate' } }
    ]);
    const checked = checkDelivery(entities, {
      format: 'openai_jsonl',
      validation_rules: [],
      output_template: null
    });
    expect(checked.rejectedRecords).toBe(2);
  });
});

describe('toOpenAiJsonl', () => {
  it('writes a line per product with absolute image links', () => {
    const text = toOpenAiJsonl([product(), product({ entity_id: 'b' })], null, {
      publicAppUrl: 'https://pim.example'
    });
    const lines = text.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      item_id: 'a',
      image_url: 'https://pim.example/api/public/images/default/one.jpg'
    });
    expect(text.endsWith('\n')).toBe(true);
  });
});

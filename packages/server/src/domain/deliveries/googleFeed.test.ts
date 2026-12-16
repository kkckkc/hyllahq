import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../variants/flattenExport';
import { checkDelivery } from './deliveryValidation';
import { feedItem, toGoogleXml, validateFeed } from './googleFeed';

const values = {
  title: 'Chair',
  description: 'A chair',
  link: 'https://shop.example/chair',
  availability: 'in_stock',
  price: [{ amount: '12', currency: 'SEK' }]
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
  validateFeed([product(overrides, changed)], null).map(({ field, reason }) => [
    field,
    reason.code
  ]);

describe('feedItem', () => {
  it('writes the attributes Google knows and fills in the id, group and images', () => {
    const images = Array.from({ length: 13 }, (_, index) => `/i/${index}.jpg`);
    const item = feedItem(
      product(
        { group_id: 'root', images },
        {
          internal_note: 'secret',
          identifier_exists: false,
          weight: 'x',
          product_weight: { amount: 1.5, unit: 'kg' }
        }
      ),
      null
    );
    expect(item).toMatchObject({
      id: 'a',
      item_group_id: 'root',
      price: '12.00 SEK',
      identifier_exists: 'no',
      product_weight: '1.5 kg',
      image_link: '/i/0.jpg',
      additional_image_link: images.slice(1, 11)
    });
    expect(item).not.toHaveProperty('internal_note');
    expect(item).not.toHaveProperty('weight');
  });

  it('takes a mapped value over the one it would fill in', () => {
    const item = feedItem(
      product({ group_id: 'root' }, { id: 'SKU-1', image_link: 'https://cdn.example/a.jpg' }),
      null
    );
    expect(item).toMatchObject({ id: 'SKU-1', image_link: 'https://cdn.example/a.jpg' });
  });

  it('takes its attributes from a layout, where dots nest them', () => {
    const template: DeliveryTemplateColumn[] = [
      { name: 'title', source: { type: 'field', field: 'heading' } },
      { name: 'shipping.country', source: { type: 'text', value: 'SE' } },
      { name: 'shipping.price', source: { type: 'field', field: 'freight' } }
    ];
    const entity = product({}, { heading: 'Stool', freight: [{ amount: '5.5', currency: 'SEK' }] });
    expect(feedItem(entity, template)).toMatchObject({
      id: 'a',
      title: 'Stool',
      shipping: { country: 'SE', price: ['5.50 SEK'] }
    });
    expect(feedItem(entity, template)).not.toHaveProperty('description');
  });
});

describe('validateFeed', () => {
  it('accepts a complete product', () => {
    expect(problems({})).toEqual([]);
  });

  it('requires what Google requires', () => {
    expect(
      problems(
        { title: ' ', description: '', link: '', availability: undefined, price: [] },
        { images: undefined }
      ).map(([field]) => field)
    ).toEqual(['title', 'description', 'link', 'image_link', 'availability', 'price']);
    expect(problems({ availability: 'preorder' })).toEqual([['availability_date', 'required']]);
  });

  it('checks lengths, allowed values and formats', () => {
    expect(problems({ title: 'x'.repeat(151) })).toEqual([['title', 'max_length']]);
    expect(problems({ id: 'x'.repeat(51) })).toEqual([['id', 'max_length']]);
    expect(problems({ availability: 'soon' })).toEqual([['availability', 'allowed_values']]);
    expect(problems({ condition: 'broken' })).toEqual([['condition', 'allowed_values']]);
    expect(problems({ link: '/chair' })).toEqual([['link', 'format']]);
    expect(problems({ image_link: 'javascript:alert(1)' })).toEqual([['image_link', 'format']]);
    expect(problems({ price: 'cheap' })).toEqual([['price', 'format']]);
    expect(
      problems({
        price: [
          { amount: '1', currency: 'SEK' },
          { amount: '1', currency: 'EUR' }
        ]
      })
    ).toEqual([['price', 'format']]);
  });

  it('holds back a second product with the same id', () => {
    const report = validateFeed([product(), product({ entity_id: 'b' }, { id: 'a' })], null);
    expect(report).toEqual([{ entity_id: 'b', field: 'id', reason: { code: 'duplicate' } }]);
  });

  it('adds to the rules of the target', () => {
    const report = checkDelivery([product(), product({ entity_id: 'b' }, { title: '' })], {
      format: 'google_xml',
      validation_rules: [{ field: 'brand', required: true }],
      output_template: null
    });
    expect(report.accepted).toEqual([]);
    expect(report.rejectedRecords).toBe(2);
  });
});

describe('toGoogleXml', () => {
  it('writes an RSS document with escaped values and absolute image links', () => {
    const xml = toGoogleXml(
      [product({ images: ['/i/a.jpg', '/i/b.jpg'] }, { title: 'A <"big"> & \u0001chair' })],
      null,
      { title: 'Web & shop', publicAppUrl: 'https://pim.example' }
    );
    expect(xml).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    expect(xml).toContain('<title>Web &amp; shop</title>');
    expect(xml).toContain('<g:title>A &lt;&quot;big&quot;&gt; &amp; chair</g:title>');
    expect(xml).toContain('<g:image_link>https://pim.example/i/a.jpg</g:image_link>');
    expect(xml).toContain(
      '<g:additional_image_link>https://pim.example/i/b.jpg</g:additional_image_link>'
    );
  });
});

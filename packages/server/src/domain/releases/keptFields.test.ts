import type { DeliveryFormat, DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { expect, it } from 'vitest';
import { keptFields } from './keptFields';

const fieldsOf = (
  format: DeliveryFormat,
  output_template: DeliveryTemplateColumn[] | null = null,
  fields?: string[]
) =>
  keptFields({
    format,
    output_template,
    fast_path: fields === undefined ? null : { fields, key_fields: ['sku'] }
  });

it('keeps what updates of their own send, and nothing else of a file', () => {
  expect(fieldsOf('json')).toEqual([]);
  expect(fieldsOf('csv', null, ['stock', 'cost'])).toEqual(['cost', 'stock']);
});

it('keeps the price and availability of each feed by its own names', () => {
  expect(fieldsOf('google_xml')).toEqual([
    'availability',
    'availability_date',
    'price',
    'sale_price',
    'sale_price_effective_date'
  ]);
  expect(fieldsOf('openai_jsonl')).toEqual(['availability', 'price', 'sale_price']);
  expect(fieldsOf('bmecat_xml')).toContain('price_amount');
});

it('finds the fields a layout fills them from', () => {
  const field = (name: string, from: string): DeliveryTemplateColumn => ({
    name,
    source: { type: 'field', field: from }
  });
  expect(
    fieldsOf('google_xml', [
      field('title', 'name'),
      field('price', 'list_price'),
      field('sale_price.amount', 'campaign'),
      { name: 'availability', source: { type: 'text', value: 'in_stock' } }
    ])
  ).toEqual(['campaign', 'list_price']);
  expect(fieldsOf('google_xml', [{ name: 'price', source: { type: 'automatic' } }])).toEqual([
    'price'
  ]);
});

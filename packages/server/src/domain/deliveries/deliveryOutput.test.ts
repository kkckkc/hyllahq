import { describe, expect, it } from 'vitest';
import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { buildDeliveryFile, buildRollbackFile, toCsv } from './deliveryOutput';

const entities = [
  { entity_id: 'a', level: 0, values: { name: 'Chair', tags: ['x', 'y'] } },
  { entity_id: 'b', level: 0, values: { name: 'Table, big', weight: 12 } }
];

describe('buildDeliveryFile', () => {
  const at = new Date('2026-03-04T05:06:07Z');

  it('builds JSON equal to the channel export', () => {
    const file = buildDeliveryFile(entities, 'json', 'web shop', at);
    expect(file.name).toBe('web_shop-2026-03-04-050607.json');
    expect(file.contentType).toBe('application/json');
    expect(file.records).toBe(2);
    expect(JSON.parse(file.bytes.toString('utf8'))).toEqual(entities);
  });

  it('builds CSV with a column for every attribute that has a value', () => {
    const file = buildDeliveryFile(entities, 'csv', 'shop', at);
    expect(file.name).toBe('shop-2026-03-04-050607.csv');
    expect(file.contentType).toContain('text/csv');
    const text = file.bytes.toString('utf8');
    expect(text).toContain('entity_id,level,name,tags,weight');
    expect(text).toContain('"Table, big"');
    expect(text).toContain('12');
  });

  it('leaves out what only a feed reads', () => {
    const feedRows = entities.map(entity => ({ ...entity, group_id: 'g', images: ['/i.jpg'] }));
    const file = buildDeliveryFile(feedRows, 'json', 'shop', at);
    expect(JSON.parse(file.bytes.toString('utf8'))).toEqual(entities);
  });

  it('names a feed the same every time', () => {
    const file = buildDeliveryFile(entities, 'google_xml', 'web shop', at, null, {
      locale: 'sv-SE',
      title: 'Web'
    });
    expect(file.name).toBe('web_shop-sv-SE.xml');
    expect(file.contentType).toContain('application/xml');
  });

  it('cannot link to images without the URL of the app', () => {
    expect(() =>
      buildDeliveryFile([{ ...entities[0]!, images: ['/i.jpg'] }], 'google_xml', 'web', at)
    ).toThrow('PUBLIC_APP_URL');
  });

  it('builds an empty file for no records', () => {
    expect(buildDeliveryFile([], 'json', 'shop', at).records).toBe(0);
    expect(toCsv([])).toContain('entity_id,level');
  });
});

describe('output templates', () => {
  const at = new Date('2026-03-04T05:06:07Z');
  const template: DeliveryTemplateColumn[] = [
    { name: 'product.title', source: { type: 'field', field: 'name' } },
    { name: 'product.weight', source: { type: 'field', field: 'weight' } },
    { name: 'id', source: { type: 'entity_id' } },
    { name: 'depth', source: { type: 'level' } },
    { name: 'brand', source: { type: 'text', value: 'Acme, Inc' } }
  ];
  const text = (format: 'json' | 'csv', rows = entities) =>
    buildDeliveryFile(rows, format, 'shop', at, template).bytes.toString('utf8');

  it('nests dotted JSON names and leaves out missing values', () => {
    expect(JSON.parse(text('json'))).toEqual([
      { product: { title: 'Chair' }, id: 'a', depth: 0, brand: 'Acme, Inc' },
      { product: { title: 'Table, big', weight: 12 }, id: 'b', depth: 0, brand: 'Acme, Inc' }
    ]);
  });

  it('keeps the column order and names in CSV, with empty cells for missing values', () => {
    expect(text('csv').slice(1).trimEnd().split(/\r?\n/)).toEqual([
      'product.title,product.weight,id,depth,brand',
      'Chair,,a,0,"Acme, Inc"',
      '"Table, big",12,b,0,"Acme, Inc"'
    ]);
  });

  it('writes the CSV header when there are no records', () => {
    expect(text('csv', [])).toContain('product.title,product.weight,id,depth,brand');
  });

  it('shapes the values of rollback operations and keeps their envelope', () => {
    const file = buildRollbackFile(
      [
        {
          product_id: 'a',
          operation: 'restore',
          entity_id: 'a',
          level: 0,
          values: { name: 'Chair', extra: 1 }
        },
        { product_id: 'b', operation: 'unpublish', entity_id: 'b', level: null, values: null }
      ],
      'json',
      'delivery',
      'release',
      template
    );
    expect(JSON.parse(file.bytes.toString('utf8')).operations).toEqual([
      {
        operation: 'restore',
        entity_id: 'a',
        level: 0,
        values: { product: { title: 'Chair' }, brand: 'Acme, Inc' }
      },
      { operation: 'unpublish', entity_id: 'b', level: null, values: null }
    ]);
  });
});

describe('an OpenAI product feed', () => {
  const at = new Date('2026-01-02T03:04:05Z');

  it('keeps its name from delivery to delivery and cannot be rolled back', () => {
    const file = buildDeliveryFile([], 'openai_jsonl', 'web shop', at, null, {
      locale: 'en',
      title: 'Web'
    });
    expect(file).toMatchObject({
      name: 'web_shop-en.jsonl',
      contentType: 'application/x-ndjson; charset=utf-8',
      records: 0
    });
    expect(() => buildRollbackFile([], 'openai_jsonl', 'delivery', 'release')).toThrow(
      'A feed cannot be rolled back'
    );
  });
});

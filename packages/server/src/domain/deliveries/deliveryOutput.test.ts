import { describe, expect, it } from 'vitest';
import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { buildDeliveryFile, buildRollbackFile, buildUpdateFile, toCsv } from './deliveryOutput';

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

  it('keeps its name from delivery to delivery and has no rollback file', () => {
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
      'A feed is rolled back with a complete file'
    );
  });
});

describe('buildUpdateFile', () => {
  const fast = { fields: ['price', 'stock'], key_fields: ['sku'] };
  const changed = [{ entity_id: 'a', level: 0, values: { sku: 'A1', name: 'Chair', stock: 4 } }];
  const text = (format: 'json' | 'csv', columns: DeliveryTemplateColumn[] | null = null) =>
    buildUpdateFile(changed, format, 'run', fast, columns).bytes.toString('utf8');
  const columns: DeliveryTemplateColumn[] = [
    { name: 'id', source: { type: 'field', field: 'sku' } },
    { name: 'title', source: { type: 'field', field: 'name' } },
    { name: 'brand', source: { type: 'text', value: 'Acme' } },
    { name: 'offer.price', source: { type: 'field', field: 'price' } },
    { name: 'offer.stock', source: { type: 'field', field: 'stock' } }
  ];

  it('holds every field of the fast path, null without a value', () => {
    expect(buildUpdateFile(changed, 'json', 'run', fast)).toMatchObject({
      name: 'update-v1-run.json',
      records: 1
    });
    expect(JSON.parse(text('json'))).toEqual({
      version: 1,
      delivery_id: 'run',
      operations: [
        { operation: 'update', entity_id: 'a', values: { sku: 'A1', price: null, stock: 4 } }
      ]
    });
    expect(text('csv')).toContain('operation,entity_id,sku,price,stock\r\nupdate,a,A1,,4');
  });

  it('uses the names of the layout, and only its columns of the fast path', () => {
    expect(JSON.parse(text('json', columns)).operations[0].values).toEqual({
      id: 'A1',
      offer: { price: null, stock: 4 }
    });
    expect(text('csv', columns)).toContain('operation,entity_id,id,offer.price,offer.stock');
  });
});

describe('names of attributes the channel has not named', () => {
  const at = new Date('2026-03-04T05:06:07Z');
  const names = new Map([
    ['id-1', 'weight'],
    ['id-2', 'price']
  ]);
  const rows = [{ entity_id: 'a', level: 0, values: { title: 'Chair', 'id-1': 3, 'id-2': 9 } }];
  const text = ({ bytes }: { bytes: Buffer }) => bytes.toString('utf8');
  const feed = { locale: '', title: 'Shop' };
  const template: DeliveryTemplateColumn[] = [
    { name: 'kg', source: { type: 'field', field: 'id-1' } }
  ];

  it('are the same in full files, updates and rollbacks', () => {
    const full = (format: 'json' | 'csv') =>
      text(buildDeliveryFile(rows, format, 'shop', at, null, feed, names));
    expect(JSON.parse(full('json'))[0].values).toEqual({ title: 'Chair', weight: 3, price: 9 });
    expect(full('csv')).toContain('entity_id,level,price,title,weight\r\na,0,9,Chair,3');

    const fast = { fields: ['id-2'], key_fields: ['title'] };
    const update = (format: 'json' | 'csv') =>
      text(buildUpdateFile(rows, format, 'run', fast, null, names));
    expect(JSON.parse(update('json')).operations[0].values).toEqual({ title: 'Chair', price: 9 });
    expect(update('csv')).toContain('operation,entity_id,title,price\r\nupdate,a,Chair,9');

    const rollback = (format: 'json' | 'csv') =>
      text(
        buildRollbackFile(
          [
            { product_id: 'a', operation: 'restore', ...rows[0]! },
            { product_id: 'b', operation: 'unpublish', entity_id: 'b', level: null, values: null }
          ],
          format,
          'run',
          'release',
          null,
          names
        )
      );
    expect(JSON.parse(rollback('json')).operations).toMatchObject([
      { values: { title: 'Chair', weight: 3, price: 9 } },
      { values: null }
    ]);
    expect(rollback('csv')).toContain('""weight"":3');
    expect(rollback('csv')).not.toContain('id-1');
  });

  it('do not change a layout or a feed', () => {
    const laidOut = buildDeliveryFile(rows, 'json', 'shop', at, template, feed, names);
    expect(JSON.parse(text(laidOut))).toEqual([{ kg: 3 }]);
    expect(text(buildDeliveryFile(rows, 'google_xml', 'shop', at, null, feed, names))).toBe(
      text(buildDeliveryFile(rows, 'google_xml', 'shop', at, null, feed))
    );
  });
});

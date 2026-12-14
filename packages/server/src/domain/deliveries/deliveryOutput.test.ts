import { describe, expect, it } from 'vitest';
import { buildDeliveryFile, toCsv } from './deliveryOutput';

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

  it('builds an empty file for no records', () => {
    expect(buildDeliveryFile([], 'json', 'shop', at).records).toBe(0);
    expect(toCsv([])).toContain('entity_id,level');
  });
});

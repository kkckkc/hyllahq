import { describe, expect, it } from 'vitest';
import { fingerprint } from '../releases/fingerprint';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { fastPathRules, layoutOf, planFastPath, withFastValues } from './fastPathPlan';

const fast = { fields: ['price', 'stock'], key_fields: ['sku'] };
const row = (entity_id: string, values: Record<string, unknown>) => ({
  entity_id,
  level: 0,
  values
});
const listed = (values: Record<string, unknown>) => [{ entity_id: 'a', row: row('a', values) }];
const changes = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  planFastPath([row('a', after)], listed(before), fast).length === 1;

describe('planFastPath', () => {
  it('finds changed, added and removed values of the fast path only', () => {
    expect(changes({ stock: 4 }, { stock: 5 })).toBe(true);
    expect(changes({}, { stock: 0 })).toBe(true);
    expect(changes({ stock: 4 }, {})).toBe(true);
    expect(changes({ stock: 4, name: 'A' }, { stock: 4, name: 'B' })).toBe(false);
    expect(changes({ sku: 'A' }, { sku: 'B' })).toBe(false);
  });

  it('compares values as they are stored', () => {
    const price = [{ amount: '1.00', currency: 'SEK' }];
    expect(changes({ price: [{ currency: 'SEK', amount: '1.00' }] }, { price })).toBe(false);
    expect(changes({}, { price: undefined })).toBe(false);
  });

  it('leaves out records the target does not hold', () => {
    expect(planFastPath([row('b', { stock: 1 })], listed({}), fast)).toEqual([]);
  });
});

it('keeps the rest of a row as it was sent', () => {
  const before = row('a', { name: 'Old', sku: 'A', price: 1, stock: 2 });
  const after = row('a', { name: 'New', sku: 'B', stock: 3 });
  expect(withFastValues(before, after, fast).values).toEqual({ name: 'Old', sku: 'A', stock: 3 });
});

it('checks only the rules about fields that are sent', () => {
  const rules = ['name', 'price', 'sku'].map(field => ({ field, required: true }));
  expect(fastPathRules(rules, fast).map(rule => rule.field)).toEqual(['price', 'sku']);
});

it('tells layouts apart by the Amazon settings that offers depend on', () => {
  const json = {
    method: 'http',
    format: 'json',
    locale: '',
    config: { url: 'https://example.com' },
    output_template: null,
    assets: 'none',
    assets_folder: 'assets',
    amazon: null
  } as DeliveryTargetDb;
  // What is stored for a target stays valid
  expect(layoutOf(json)).toBe(
    fingerprint(['http', 'json', '', { url: 'https://example.com' }, null])
  );
  const amazon = {
    marketplace_id: 'A1PA6795UKMFR9',
    seller_id: 'S',
    client_id: 'c',
    sku_field: null,
    price_field: 'price',
    stock_field: 'stock',
    product_types: []
  };
  const target = { ...json, amazon };
  expect(layoutOf({ ...target, amazon: { ...amazon, seller_id: 'T' } })).not.toBe(layoutOf(target));
  expect(layoutOf({ ...target, amazon: { ...amazon, client_id: 'd' } })).toBe(layoutOf(target));
});

it('compares and keeps what links are to', () => {
  const linked = (name: string) => ({
    ...row('a', { price: '1' }),
    links: { price: { id: '1', name }, other: { id: '2', name } }
  });
  const held = [{ entity_id: 'a', row: linked('Old') }];
  expect(planFastPath([linked('Old')], held, fast)).toEqual([]);
  expect(planFastPath([linked('New')], held, fast)).toHaveLength(1);
  expect(withFastValues(linked('Old'), linked('New'), fast).links).toEqual({
    price: { id: '1', name: 'New' },
    other: { id: '2', name: 'Old' }
  });
});

it('tells layouts apart by the assets of an automatic file only', () => {
  const target = {
    format: 'json',
    output_template: null,
    assets: 'none',
    assets_folder: 'assets',
    amazon: null
  } as DeliveryTargetDb;
  expect(layoutOf({ ...target, assets: 'links' })).not.toBe(layoutOf(target));
  const output_template = [{ name: 'id', source: { type: 'entity_id' as const } }];
  expect(layoutOf({ ...target, output_template, assets: 'links' })).toBe(
    layoutOf({ ...target, output_template })
  );
});

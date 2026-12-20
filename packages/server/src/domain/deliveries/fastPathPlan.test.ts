import { describe, expect, it } from 'vitest';
import { fastPathRules, planFastPath, withFastValues } from './fastPathPlan';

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

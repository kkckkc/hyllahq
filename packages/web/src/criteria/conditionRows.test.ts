import { describe, expect, it } from 'vitest';
import { type ConditionRow, fieldKey, replaceRow, withEmptyRow, withoutRow } from './conditionRows';

const status: ConditionRow = { key: 3, field: 'status', criteria: { status: 'active' } };

describe('condition rows', () => {
  it('adds a row about nothing, with a key of its own', () => {
    expect(withEmptyRow([])).toEqual([{ key: 0, field: null, criteria: {} }]);
    expect(withEmptyRow([status])).toEqual([status, { key: 4, field: null, criteria: {} }]);
  });

  it('replaces and removes a row by its key', () => {
    const rows = withEmptyRow([status]);
    const text: ConditionRow = { key: 4, field: 'text', criteria: {} };
    expect(replaceRow(rows, text)).toEqual([status, text]);
    expect(withoutRow(rows, 3)).toEqual([rows[1]]);
  });

  it('tells attributes apart from each other and from what is not chosen', () => {
    const keys = [
      fieldKey({ field: null }),
      fieldKey(status),
      fieldKey({ field: 'attribute', attributeId: 'a' }),
      fieldKey({ field: 'attribute', attributeId: 'status' })
    ];
    expect(new Set(keys).size).toBe(4);
  });
});

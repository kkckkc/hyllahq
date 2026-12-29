import { describe, expect, it } from 'vitest';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Condition } from '@hyllahq/api-types/recordFilter';
import {
  conditionOf,
  type ConditionRow,
  fieldKey,
  replaceRow,
  rowAbout,
  rowOf,
  testsFor,
  withEmptyRow,
  withOwnScope,
  withoutRow,
  withTest
} from './conditionRows';

const attribute = (type: string) => ({ id: type, type, config: {} }) as unknown as Attribute;

const status: ConditionRow = {
  key: 3,
  field: 'status',
  test: 'any_of',
  asked: { values: ['active'] }
};

describe('condition rows', () => {
  it('adds a row about nothing, with a key of its own', () => {
    expect(withEmptyRow([])).toEqual([{ key: 0, field: null, asked: {} }]);
    expect(withEmptyRow([status])).toEqual([status, { key: 4, field: null, asked: {} }]);
  });

  it('replaces and removes a row by its key', () => {
    const rows = withEmptyRow([status]);
    const text: ConditionRow = { key: 4, field: 'text', asked: {} };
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

describe('the test of a row', () => {
  it('starts with the one asked for most', () => {
    expect(rowAbout(1, 'attribute', attribute('number')).test).toBe('range');
    expect(rowAbout(1, 'attribute', attribute('select')).test).toBe('any_of');
    expect(rowAbout(1, 'attribute', attribute('text')).test).toBe('equals');
    expect(rowAbout(1, 'attribute', attribute('rich_text')).test).toBe('contains');
    expect(rowAbout(1, 'attribute', attribute('price')).test).toBe('is_empty');
    expect(rowAbout(1, 'identifier').test).toBe('is_not_empty');
    expect(rowAbout(1, 'text').test).toBeUndefined();
    expect(testsFor('attribute', attribute('boolean'))).not.toContain('equals');
    const reference = (multiple: boolean) =>
      ({ ...attribute('entity_reference'), config: { multiple } }) as unknown as Attribute;
    expect(testsFor('attribute', reference(true))).toContain('at_least');
    expect(testsFor('attribute', reference(false))).not.toContain('at_least');
  });

  it('keeps what the next one asks as well, and where values are read', () => {
    const row: ConditionRow = {
      key: 1,
      field: 'attribute',
      attributeId: 'select',
      test: 'any_of',
      asked: { values: ['red'], locale: 'sv' }
    };
    const none = withTest(row, 'none_of');
    expect(none.asked).toEqual({ values: ['red'], locale: 'sv' });
    expect(withTest(none, 'is_empty').asked).toEqual({ locale: 'sv' });
    const part = { ...withTest(row, 'contains'), asked: { text: 'red', locale: 'sv' } };
    expect(withTest(part, 'not_contains').asked).toEqual({ text: 'red', locale: 'sv' });
    expect(withTest(part, 'at_least').asked).toEqual({ locale: 'sv' });
    const two = { ...withTest(row, 'at_least'), asked: { count: 2 } };
    expect(withTest(two, 'at_most').asked).toEqual({ count: 2 });
    expect(withTest(two, 'any_of').asked.count).toBeUndefined();
    const equals = { ...withTest(row, 'equals'), kept: 'red' };
    expect(withTest(equals, 'not_equals').kept).toBe('red');
    expect(withTest(equals, 'any_of').kept).toBeUndefined();
  });
});

describe('the condition of a row', () => {
  it('is the one the row was made from', () => {
    const about = { field: 'attribute', attribute_id: 'number' } as const;
    const conditions: Condition[] = [
      { field: 'status', op: 'none_of', values: ['draft'] },
      { field: 'identifier', op: 'is_empty', system: 'gtin' },
      { field: 'completeness', channel: 'web', locale: '', max: 99 },
      { field: 'signal', channel: 'web', kind: 'rating', min: 0, locale: '' },
      { field: 'category', op: 'none_of', values: ['c'] },
      { field: 'uncategorized', tree: 'main' },
      { field: 'readiness', channel: 'web', locale: '', value: 'not_ready' },
      { ...about, op: 'range', min: '5', locale: 'sv' },
      { ...about, op: 'not_equals', value: 0 },
      { ...about, op: 'contains', text: 'merino', locale: 'sv' },
      { ...about, op: 'not_contains', text: 'TBD' },
      { ...about, op: 'at_least', count: 3 },
      { ...about, op: 'at_most', count: 0 },
      { ...about, op: 'is_empty', channel: 'web' }
    ];
    for (const condition of conditions) {
      const row = rowOf(condition, 1);
      expect(conditionOf(row, [attribute('number')])).toEqual(condition);
    }
  });

  it('is missing while the row asks nothing', () => {
    const number = attribute('number');
    const unfinished: ConditionRow[] = [
      { key: 1, field: null, asked: {} },
      { key: 1, field: 'status', test: 'any_of', asked: { values: [] } },
      { key: 1, field: 'text', asked: { text: ' ' } },
      { key: 1, field: 'category', test: 'any_of', asked: {} },
      { key: 1, field: 'uncategorized', asked: {} },
      { key: 1, field: 'readiness', asked: { channel: 'web', locale: 'en' } },
      { key: 1, field: 'completeness', asked: { channel: 'web', locale: 'en' } },
      { ...rowAbout(1, 'attribute', number), asked: { min: '' } },
      { ...rowAbout(1, 'attribute', number), test: 'equals' },
      { ...rowAbout(1, 'attribute', number), test: 'contains', asked: { text: ' ab ' } },
      { ...rowAbout(1, 'attribute', number), test: 'at_least', asked: { count: 0 } },
      { ...rowAbout(1, 'attribute', number), test: 'at_most' }
    ];
    for (const row of unfinished) expect(conditionOf(row, [number])).toBeNull();
  });

  it('reads completeness and readiness where a release does, also after that changes', () => {
    const web = { channel: 'web', locale: 'en' };
    const ready = withOwnScope(rowAbout(0, 'readiness'), web);
    expect(conditionOf(ready, [])).toEqual({ field: 'readiness', value: 'ready', ...web });
    const print = { channel: 'print', locale: 'sv' };
    expect(withOwnScope(ready, print).asked).toMatchObject(print);
    // Until a channel is chosen there is nothing to fill in
    expect(withOwnScope(ready, { channel: '', locale: '' })).toBe(ready);
    expect(withOwnScope(status, web)).toBe(status);
    expect(withOwnScope(ready, undefined)).toBe(ready);
  });
});

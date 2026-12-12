import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import {
  bulkRecords,
  cellErrors,
  chunkRecords,
  countStaged,
  findReplace,
  parseTsv,
  pasteTargets,
  settle,
  stageCell
} from './recordGrid';

const text = {
  id: 'a1',
  type: 'text',
  localizable: true,
  scopable: false
} as unknown as Attribute;
const price = {
  id: 'a2',
  type: 'number',
  localizable: false,
  scopable: false
} as unknown as Attribute;

describe('stageCell', () => {
  it('keeps an edit and drops it when it is put back', () => {
    const staged = stageCell({}, 'r1', text, 'sv-SE', 'web', 'Stol', 'Chair');
    expect(staged).toEqual({
      r1: { 'a1:sv-SE:*': { attributeId: 'a1', locale: 'sv-SE', channel: '*', text: 'Stol' } }
    });
    expect(countStaged(staged)).toBe(1);
    expect(stageCell(staged, 'r1', text, 'sv-SE', 'web', 'Chair', 'Chair')).toEqual({});
  });
});

describe('bulkRecords', () => {
  it('sends numbers as numbers and an emptied cell as null', () => {
    let staged = stageCell({}, 'r1', price, 'en', '*', '12.5', '');
    staged = stageCell(staged, 'r2', text, 'en', '*', '', 'Old');
    const attributes = new Map([text, price].map(a => [a.id, a]));
    expect(bulkRecords(staged, attributes)).toEqual([
      {
        ref: 'r1',
        match: { id: 'r1' },
        values: [{ attribute_id: 'a2', locale: '*', channel: '*', value: 12.5 }]
      },
      {
        ref: 'r2',
        match: { id: 'r2' },
        values: [{ attribute_id: 'a1', locale: 'en', channel: '*', value: null }]
      }
    ]);
  });
});

describe('save results', () => {
  const staged = {
    r1: { k: { attributeId: 'a1', locale: '*', channel: '*', text: 'x' } },
    r2: { k: { attributeId: 'a1', locale: '*', channel: '*', text: 'y' } }
  };
  const results = [
    { ref: 'r1', status: 'updated' as const },
    {
      ref: 'r2',
      status: 'error' as const,
      error: { message: 'bad', field_errors: { 'a1:*:*': 'Too long' } }
    }
  ];

  it('keeps the rows that failed, with their messages', () => {
    expect(Object.keys(settle(staged, results))).toEqual(['r2']);
    expect(cellErrors(results)).toEqual({ r2: { 'a1:*:*': 'Too long' } });
  });
});

describe('chunkRecords', () => {
  it('splits into calls of at most the size', () => {
    expect(chunkRecords([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('paste', () => {
  it('reads spreadsheet text and clips it to the grid', () => {
    expect(parseTsv('a\tb\r\nc\td\n')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ]);
    expect(
      pasteTargets(
        { row: 1, col: 1 },
        [
          ['a', 'b'],
          ['c', 'd']
        ],
        3,
        2
      )
    ).toEqual([
      { row: 1, col: 1, text: 'a' },
      { row: 2, col: 1, text: 'c' }
    ]);
  });
});

describe('findReplace', () => {
  it('replaces, ignoring case unless asked, and says nothing when there is no match', () => {
    expect(findReplace('Red Jacket', 'red', 'Blue')).toBe('Blue Jacket');
    expect(findReplace('Red Jacket', 'red', 'Blue', { matchCase: true })).toBeNull();
    expect(findReplace('Red', 'red', 'Blue', { wholeValue: true })).toBe('Blue');
    expect(findReplace('Reddish', 'red', 'Blue', { wholeValue: true })).toBeNull();
    expect(findReplace('a.b', '.', '-')).toBe('a-b');
  });
});

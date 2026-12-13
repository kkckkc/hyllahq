import { describe, expect, it } from 'vitest';
import { CellError } from '@hyllahq/api-types/attributeTypes/definition';
import { cellToValue, valueToCell } from './csvValues';

const attr = (type: string, config: unknown = {}) => ({ type, config });

describe('cellToValue', () => {
  it('reads numbers with a point or a comma', () => {
    expect(cellToValue(attr('number'), ' 12.5 ')).toBe(12.5);
    expect(cellToValue(attr('number'), '12,5')).toBe(12.5);
    expect(cellToValue(attr('number'), '-3')).toBe(-3);
    expect(() => cellToValue(attr('number'), '12 kg')).toThrow(CellError);
  });

  it('reads booleans', () => {
    expect(cellToValue(attr('boolean'), 'TRUE')).toBe(true);
    expect(cellToValue(attr('boolean'), 'no')).toBe(false);
    expect(() => cellToValue(attr('boolean'), 'maybe')).toThrow(CellError);
  });

  it('reads lists, measurements and prices', () => {
    expect(cellToValue(attr('multi_select'), 'red| blue |')).toEqual(['red', 'blue']);
    expect(cellToValue(attr('entity_reference', { multiple: true }), 'a|b')).toEqual(['a', 'b']);
    expect(cellToValue(attr('entity_reference'), ' a ')).toBe('a');
    expect(cellToValue(attr('measurement'), '650 cuin')).toEqual({
      amount: 650,
      unit: 'cuin'
    });
    expect(cellToValue(attr('price'), '19,90 EUR|21.00 USD')).toEqual([
      { amount: '19.90', currency: 'EUR' },
      { amount: '21.00', currency: 'USD' }
    ]);
    expect(() => cellToValue(attr('measurement'), '650')).toThrow(CellError);
  });

  it('keeps text as it is, but takes off formula protection', () => {
    expect(cellToValue(attr('text'), ' Two  spaces ')).toBe(' Two  spaces ');
    expect(cellToValue(attr('text'), "'=1+1")).toBe('=1+1');
  });

  it('reads tables as JSON', () => {
    expect(cellToValue(attr('table'), '[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(() => cellToValue(attr('table'), '[')).toThrow(CellError);
  });
});

describe('valueToCell', () => {
  it('writes what cellToValue reads', () => {
    const cases: [ReturnType<typeof attr>, unknown][] = [
      [attr('number'), 12.5],
      [attr('boolean'), false],
      [attr('multi_select'), ['red', 'blue']],
      [attr('measurement'), { amount: 650, unit: 'cuin' }],
      [attr('price'), [{ amount: '19.90', currency: 'EUR' }]],
      [attr('table'), [{ a: 1 }]],
      [attr('text'), 'Hello']
    ];
    for (const [attribute, value] of cases) {
      expect(cellToValue(attribute, valueToCell(attribute, value))).toEqual(value);
    }
    expect(valueToCell(attr('text'), null)).toBe('');
  });
});

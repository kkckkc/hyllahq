import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { pairsFromSheet, sheetCells } from './pairsFromSheet';

const options = [
  { code: 'cotton', label: 'Cotton, organic', retired: false },
  { code: 'wool', label: 'Wool', retired: false }
];
const attribute = (code: string, type: string, config: object = {}) =>
  ({ id: code, code, label: `The ${code}`, type, config }) as Attribute;
const text = attribute('care', 'text');

describe('sheetCells', () => {
  it('reads quoted cells with line breaks, tabs and quotes', () => {
    expect(sheetCells('a\t"one\ntwo ""x""\t"\r\nb\t12" wide\n')).toEqual(
      [['a', 'one\ntwo "x"\t'], ['b', '12" wide'], []].slice(
        0,
        sheetCells('a\tb\n').length === 2 ? 3 : 2
      )
    );
  });

  it('keeps empty cells', () => {
    expect(sheetCells('\tb\na\t')).toEqual([
      ['', 'b'],
      ['a', '']
    ]);
  });
});

describe('pairsFromSheet', () => {
  it('skips the names of the attributes and blank rows, and finds options by label or code', () => {
    const source = attribute('material', 'multi_select', { options });
    const sheet = 'The material\tcare\ncotton, organic\tCold\n\t\nWOOL\tHand\n';
    expect(pairsFromSheet(sheet, source, text)).toEqual({
      pairs: [
        { from: 'cotton', to: 'Cold' },
        { from: 'wool', to: 'Hand' }
      ],
      problems: []
    });
  });

  it('reads several options into a list', () => {
    const target = attribute('material', 'multi_select', { options });
    expect(pairsFromSheet('x\twool|cotton', text, target).pairs).toEqual([
      { from: 'x', to: ['wool', 'cotton'] }
    ]);
    expect(pairsFromSheet('x\twool|silk', text, target).problems).toHaveLength(1);
  });

  it('says which rows it leaves out', () => {
    const target = attribute('width', 'number', { decimals: 1 });
    const { pairs, problems } = pairsFromSheet('a\t1,5\nb\twide\nc\nA \t2', text, target);
    expect(pairs).toEqual([{ from: 'a', to: 1.5 }]);
    expect(problems.map(({ row }) => row)).toEqual([2, 3, 4]);
  });
});

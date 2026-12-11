import { describe, expect, it } from 'vitest';
import {
  createCsvParser,
  detectDelimiter,
  formatCsvRecord,
  parseCsv,
  readCsvRecords,
  unprotectField
} from './csv';

const inPieces = (text: string, size: number) => {
  const parser = createCsvParser();
  const records: string[][] = [];
  for (let i = 0; i < text.length; i += size) records.push(...parser.push(text.slice(i, i + size)));
  records.push(...parser.end());
  return records;
};

describe('parseCsv', () => {
  it('reads fields and records', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3']
    ]);
  });

  it('reads a last record without a line break, and CRLF and lone CR', () => {
    expect(parseCsv('a,b\r\n1,2\r3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4']
    ]);
  });

  it('reads quoted fields with delimiters, line breaks and doubled quotes', () => {
    expect(parseCsv('a,b\n"x, y","line\nbreak ""quoted"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'line\nbreak "quoted"']
    ]);
  });

  it('keeps empty fields', () => {
    expect(parseCsv('a,b,c\n,,\n"",x,\n')).toEqual([
      ['a', 'b', 'c'],
      ['', '', ''],
      ['', 'x', '']
    ]);
  });

  it('drops a BOM and detects semicolons and tabs', () => {
    expect(parseCsv('﻿a;b\n1,5;2\n')).toEqual([
      ['a', 'b'],
      ['1,5', '2']
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2']
    ]);
  });

  it('reads the same in pieces of any size', () => {
    const text = '﻿sku;"na;me"\r\n1;"multi\r\nline ""q"""\r\n2;plain\r\n';
    const whole = parseCsv(text);
    expect(whole).toEqual([
      ['sku', 'na;me'],
      ['1', 'multi\r\nline "q"'],
      ['2', 'plain']
    ]);
    for (const size of [1, 2, 3, 5, 7]) expect(inPieces(text, size)).toEqual(whole);
  });
});

describe('detectDelimiter', () => {
  it('ignores delimiters in quotes', () => {
    expect(detectDelimiter('"a;b;c",d,e\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });
});

describe('readCsvRecords', () => {
  it('decodes UTF-8 split across pieces', async () => {
    const bytes = new TextEncoder().encode('namn,ö\nÅsa,😀\n');
    async function* pieces() {
      for (let i = 0; i < bytes.length; i += 1) yield bytes.slice(i, i + 1);
    }
    const records: string[][] = [];
    for await (const record of readCsvRecords(pieces())) records.push(record);
    expect(records).toEqual([
      ['namn', 'ö'],
      ['Åsa', '😀']
    ]);
  });
});

describe('formatCsvRecord', () => {
  it('quotes what must be quoted', () => {
    expect(formatCsvRecord(['a', 'b,c', 'd"e', 'f\ng', ' h'])).toBe(
      'a,"b,c","d""e","f\ng"," h"\r\n'
    );
  });

  it('protects formulas but not negative numbers, and reads them back', () => {
    expect(formatCsvRecord(['=SUM(A1)', '-12.5', '-x', '@a'])).toBe("'=SUM(A1),-12.5,'-x,'@a\r\n");
    expect(unprotectField("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(unprotectField("'quoted")).toBe("'quoted");
  });

  it('round-trips through the parser', () => {
    const fields = ['plain', 'with, comma', 'with "quote"', 'two\r\nlines', ''];
    expect(parseCsv(formatCsvRecord(fields))).toEqual([fields]);
  });
});

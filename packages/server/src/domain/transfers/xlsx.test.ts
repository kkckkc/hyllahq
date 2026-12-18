import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import { openWorkbook, looksLikeXlsx, toCsv, XlsxError } from './xlsx';

const workbook = async () => {
  const book = new ExcelJS.Workbook();
  const first = book.addWorksheet('Products');
  first.addRow(['Supplier price list']);
  first.addRow(['sku', 'name', 'price', 'launched', 'active']);
  first.addRow(['A1', 'Chair', 12.5, new Date(Date.UTC(2025, 2, 4)), true]);
  first.addRow(['A2', { richText: [{ text: 'Ta' }, { text: 'ble' }] }, 99, null, false]);
  first.getCell('C5').value = { formula: 'C3*2', result: 25 };
  first.getCell('A5').value = 'A3';
  book.addWorksheet('Other').addRow(['x']);
  return new Uint8Array(await book.xlsx.writeBuffer());
};

describe('xlsx', () => {
  it('recognises a workbook by its signature', async () => {
    expect(looksLikeXlsx(await workbook())).toBe(true);
    expect(looksLikeXlsx(new TextEncoder().encode('a,b\n1,2'))).toBe(false);
  });

  it('lists the sheets in order', async () => {
    expect((await openWorkbook(await workbook())).sheets).toEqual(['Products', 'Other']);
  });

  it('reads a sheet from the header row, as text', async () => {
    const records = (await openWorkbook(await workbook())).records('Products', 2);
    expect(records[0]).toEqual(['sku', 'name', 'price', 'launched', 'active']);
    expect(records[1]).toEqual(['A1', 'Chair', '12.5', '2025-03-04', 'true']);
    expect(records[2]?.[1]).toBe('Table');
    expect(records[3]?.[2]).toBe('25');
    expect(records).toHaveLength(4);
  });

  it('keeps rows a sheet does not store as blank records', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('S');
    sheet.getCell('A1').value = 'sku';
    sheet.getCell('A4').value = 'B1';
    const opened = await openWorkbook(new Uint8Array(await book.xlsx.writeBuffer()));
    expect(opened.records('S', 1)).toEqual([['sku'], [], [], ['B1']]);
  });

  it('writes the records as CSV', async () => {
    const csv = new TextDecoder().decode(
      toCsv([
        ['a', 'b,c'],
        ['1', '']
      ])
    );
    expect(parseCsv(csv)).toEqual([
      ['a', 'b,c'],
      ['1', '']
    ]);
  });

  it('refuses a missing sheet, an empty header row and a file that is not a workbook', async () => {
    const opened = await openWorkbook(await workbook());
    expect(() => opened.records('Nope', 1)).toThrow(XlsxError);
    expect(() => opened.records('Other', 5)).toThrow(XlsxError);
    await expect(openWorkbook(new TextEncoder().encode('a,b'))).rejects.toThrow(XlsxError);
  });
});

import ExcelJS from 'exceljs';
import { formatCsvRecord } from './csv';

/** How a stored file is told to be an Excel workbook. */
export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The first bytes of every `.xlsx` file: it is a ZIP archive. */
export const looksLikeXlsx = (bytes: Uint8Array) =>
  bytes.byteLength > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03;

/** A workbook that cannot be read, or a sheet or row it does not have. */
export class XlsxError extends Error {}

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** A date as a CSV cell would hold it: the day alone when there is no time of day. */
const dateText = (date: Date) => {
  const day = `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return date.getTime() % 86_400_000 === 0 ? day : date.toISOString();
};

/** The text a cell shows. Formulas give their last result; a cell with an error is empty. */
export const cellText = (value: ExcelJS.CellValue | undefined): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return dateText(value);
  if ('error' in value) return '';
  if ('richText' in value) return value.richText.map(part => part.text).join('');
  if ('formula' in value || 'sharedFormula' in value) {
    return cellText((value as { result?: ExcelJS.CellValue }).result);
  }
  if ('hyperlink' in value) return String(value.text ?? value.hyperlink);
  return '';
};

/** A workbook, read whole: a spreadsheet file is read once, when it is uploaded or imported. */
export type Workbook = {
  sheets: string[];
  /** The records of a sheet from the header row on; rows a sheet does not store are blank. */
  records: (sheet: string, headerRow: number) => string[][];
};

export const openWorkbook = async (bytes: Uint8Array): Promise<Workbook> => {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(bytes) as never);
  } catch {
    throw new XlsxError('The file is not a readable Excel workbook (.xlsx)');
  }
  const sheets = book.worksheets.map(sheet => sheet.name);
  return {
    sheets,
    records: (name, headerRow) => {
      const sheet = book.getWorksheet(name);
      if (sheet === undefined) throw new XlsxError(`The workbook has no sheet '${name}'`);
      const records: string[][] = [];
      let last = headerRow - 1;
      sheet.eachRow({ includeEmpty: false }, (row, number) => {
        if (number < headerRow) return;
        // A sheet stores no blank rows; they stay blank records, so rows keep their order
        for (; last + 1 < number; last++) records.push([]);
        const values = row.values as ExcelJS.CellValue[];
        const cells: string[] = [];
        // `values` is 1-based: its first element is a hole
        for (let index = 1; index < values.length; index++) cells.push(cellText(values[index]));
        records.push(cells);
        last = number;
      });
      if (records.length === 0) throw new XlsxError(`Row ${headerRow} of '${name}' is empty`);
      return records;
    }
  };
};

/** The records as a CSV file, which is what an import reads. */
export const toCsv = (records: readonly (readonly string[])[]) =>
  new TextEncoder().encode(records.map(record => formatCsvRecord(record)).join(''));

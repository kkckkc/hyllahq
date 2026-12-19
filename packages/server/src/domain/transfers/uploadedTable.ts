import type { UploadedFile } from '@hyllahq/api-types/transfersContract';
import { ORPCError } from '@orpc/server';
import { isBlankRecord, parseCsv } from './csv';
import { looksLikeXlsx, openWorkbook, type Workbook, XlsxError } from './xlsx';

const SAMPLE_ROWS = 5;

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

type FilePreview = Pick<UploadedFile, 'columns' | 'sample_rows' | 'row_count'>;

/** The workbook of an uploaded file, or a refusal that says why it cannot be read. */
export const readWorkbook = async (bytes: Uint8Array) => {
  try {
    return await openWorkbook(bytes);
  } catch (error) {
    if (error instanceof XlsxError) throw badRequest(error.message);
    throw error;
  }
};

export const sheetRecords = (workbook: Workbook, sheet: string, headerRow: number) => {
  try {
    return workbook.records(sheet, headerRow);
  } catch (error) {
    if (error instanceof XlsxError) throw badRequest(error.message);
    throw error;
  }
};

/** The records of an uploaded CSV file or workbook, the first of which names the columns. */
export const readTable = async (
  bytes: Uint8Array,
  { sheet, headerRow = 1 }: { sheet?: string | undefined; headerRow?: number | undefined } = {}
) => {
  if (looksLikeXlsx(bytes)) {
    const opened = await readWorkbook(bytes);
    const chosen = sheet ?? opened.sheets[0];
    if (chosen === undefined) throw badRequest('The workbook has no sheets');
    return {
      records: sheetRecords(opened, chosen, headerRow),
      headerAt: `row ${headerRow}`,
      workbook: { sheets: opened.sheets, sheet: chosen, header_row: headerRow }
    };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw badRequest('The file must be CSV in UTF-8, or an Excel workbook (.xlsx)');
  }
  return { records: parseCsv(text), headerAt: 'the first row', workbook: null };
};

/** The named columns of a table and the rows below them that are not blank. */
export const tableOf = (records: string[][], headerAt: string) => {
  const [header = [], ...rows] = records;
  const columns = header.map(column => column.trim());
  if (columns.length === 0 || columns.some(column => column === '')) {
    throw badRequest(`Every column needs a name in ${headerAt}`);
  }
  const duplicate = columns.find((column, index) => columns.indexOf(column) !== index);
  if (duplicate !== undefined) throw badRequest(`Column '${duplicate}' appears twice`);
  return { columns, rows: rows.filter(row => !isBlankRecord(row)) };
};

/** The column names and first rows to map. */
export const previewOf = (records: string[][], headerAt: string): FilePreview => {
  const { columns, rows } = tableOf(records, headerAt);
  return { columns, sample_rows: rows.slice(0, SAMPLE_ROWS), row_count: rows.length };
};

import type { ImportFormat } from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import { isBlankRecord, readCsvRecords } from './csv';
import { bmecatReader } from './bmecatReader';
import { readFileParts } from './transferSupport';

/** What a record gives one mapped column: a CSV cell, a JSON value, or nothing at all. */
export type Cell =
  { kind: 'csv'; text: string } | { kind: 'json'; value: unknown } | { kind: 'absent' };

/** A record of the input, whatever its format. */
export type InputRecord = {
  /** Counts the records from 1; a CSV file counts its header, as a spreadsheet does. */
  position: number;
  /** Where the record is in the input, e.g. row 12 */
  ref: string;
  /** Its identifier; empty if it has none. */
  key: string;
  /** One for each mapped column, in order. */
  cells: Cell[];
  /** A blank line of a file, which counts but is not applied. */
  blank: boolean;
};

/** Reads the records of an input from the start, as often as it is called. */
export type RecordReader = () => AsyncGenerator<InputRecord>;

/** What a cell asks of its record, compared between imports. CSV cells keep their old form. */
export const cellFingerprint = (cell: Cell): unknown =>
  cell.kind === 'csv'
    ? cell.text
    : cell.kind === 'absent'
      ? null
      : typeof cell.value === 'string'
        ? cell.value
        : { json: cell.value };

const csvReader = async (
  db: DatabaseAdapter,
  fileId: string,
  match: string,
  columns: readonly string[]
): Promise<RecordReader> => {
  let header: string[] = [];
  for await (const record of readCsvRecords(readFileParts(db, fileId))) {
    header = record.map(column => column.trim());
    break;
  }
  const indexOf = (column: string) => {
    const index = header.indexOf(column.trim());
    if (index < 0) throw new PermanentJobError(`The file has no column '${column}'`);
    return index;
  };
  const keyIndex = indexOf(match);
  const indexes = columns.map(indexOf);
  return async function* () {
    let line = 0;
    for await (const record of readCsvRecords(readFileParts(db, fileId))) {
      line++;
      if (line === 1) continue;
      yield {
        position: line,
        ref: `row ${line}`,
        key: record[keyIndex]?.trim() ?? '',
        cells: indexes.map(index => ({
          kind: 'csv',
          text: record[index] ?? ''
        })),
        blank: isBlankRecord(record)
      };
    }
  };
};

/** The lines of text arriving in pieces, decoding UTF-8 across piece boundaries. */
async function* readLines(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8');
  let rest = '';
  for await (const piece of pieces) {
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  rest += decoder.decode();
  if (rest !== '') yield rest;
}

const keyOf = (value: unknown) =>
  typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : '';

const jsonReader = (
  db: DatabaseAdapter,
  fileId: string,
  match: string,
  columns: readonly string[]
): RecordReader =>
  async function* () {
    let position = 0;
    for await (const line of readLines(readFileParts(db, fileId))) {
      if (line.trim() === '') continue;
      position++;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line) as Record<string, unknown>;
      } catch {
        throw new PermanentJobError(`Record ${position} of the file is not JSON`);
      }
      const has = (name: string) => Object.hasOwn(record, name);
      yield {
        position,
        ref: `record ${position}`,
        key: has(match) ? keyOf(record[match]) : '',
        cells: columns.map(column =>
          has(column) ? { kind: 'json', value: record[column] } : { kind: 'absent' }
        ),
        blank: false
      };
    }
  };

/**
 * The reader of an input file: a CSV file whose header names the columns, or JSON records one per
 * line whose top-level properties do, or a BMEcat catalog whose articles have the fields of
 * `readBmecatArticles`. A CSV file that lacks a column stops the import for good.
 */
export const openRecords = (
  db: DatabaseAdapter,
  fileId: string,
  format: ImportFormat,
  match: string,
  columns: readonly string[]
): Promise<RecordReader> =>
  format === 'csv'
    ? csvReader(db, fileId, match, columns)
    : format === 'bmecat'
      ? Promise.resolve(bmecatReader(db, fileId, match, columns))
      : Promise.resolve(jsonReader(db, fileId, match, columns));

/** Records pushed as JSON, stored one per line. */
export const toJsonLines = (records: readonly Record<string, unknown>[]) =>
  records.map(record => `${JSON.stringify(record)}\n`).join('');

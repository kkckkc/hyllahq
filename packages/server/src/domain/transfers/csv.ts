/**
 * CSV as RFC 4180 describes it: fields separated by a delimiter, records by CRLF or LF, quoted
 * fields may hold delimiters, line breaks and doubled quotes. The delimiter is detected from the
 * header, so files saved by spreadsheets with `;` or tabs read too. A leading BOM is dropped.
 */

export type CsvDelimiter = ',' | ';' | '\t';

const DELIMITERS: CsvDelimiter[] = [',', ';', '\t'];

/** The delimiter that occurs most often outside quotes in the first line; `,` by default. */
export const detectDelimiter = (text: string): CsvDelimiter => {
  const counts = new Map<string, number>();
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted) counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  return DELIMITERS.reduce((best, candidate) =>
    (counts.get(candidate) ?? 0) > (counts.get(best) ?? 0) ? candidate : best
  );
};

/** A parser that takes text in pieces of any size and gives the records completed so far. */
export const createCsvParser = () => {
  let delimiter: CsvDelimiter | null = null;
  // Text held back until the first line is complete, to detect the delimiter
  let head = '';
  let field = '';
  let record: string[] = [];
  let quoted = false;
  // The quote just read inside a quoted field may close it or start a doubled quote
  let quoteSeen = false;
  // The field has content, or was quoted
  let started = false;
  // A CR ended the record, so an LF right after it is part of the same line break
  let skipLf = false;

  const parse = (text: string) => {
    const records: string[][] = [];
    const endField = () => {
      record.push(field);
      field = '';
      started = false;
    };
    const endRecord = () => {
      endField();
      records.push(record);
      record = [];
    };

    for (const char of text) {
      if (skipLf) {
        skipLf = false;
        if (char === '\n') continue;
      }
      if (quoted) {
        if (!quoteSeen) {
          if (char === '"') quoteSeen = true;
          else field += char;
          continue;
        }
        quoteSeen = false;
        if (char === '"') {
          field += '"';
          continue;
        }
        // The quote closed the field; the character after it is read as usual
        quoted = false;
      }
      if (char === '"' && !started) {
        quoted = true;
        started = true;
      } else if (char === delimiter) {
        endField();
      } else if (char === '\n') {
        endRecord();
      } else if (char === '\r') {
        endRecord();
        skipLf = true;
      } else {
        field += char;
        started = true;
      }
    }
    return { records, endRecord };
  };

  const start = (text: string, final: boolean) => {
    if (delimiter !== null) return text;
    head += text;
    // Wait for the whole first line, unless this is all there is
    if (!final && !/[\r\n]/.test(head.replace(/"[^"]*"/g, ''))) return null;
    const all = head.startsWith('\uFEFF') ? head.slice(1) : head;
    head = '';
    delimiter = detectDelimiter(all);
    return all;
  };

  return {
    /** The records completed by this piece of text. */
    push: (text: string): string[][] => {
      const ready = start(text, false);
      return ready === null ? [] : parse(ready).records;
    },
    /** The last record, if the text did not end with a line break. */
    end: (): string[][] => {
      const { records, endRecord } = parse(start('', true) ?? '');
      if (quoteSeen) {
        quoted = false;
        quoteSeen = false;
      }
      if (field !== '' || started || record.length > 0) endRecord();
      return records;
    }
  };
};

/** Parses a whole text. */
export const parseCsv = (text: string): string[][] => {
  const parser = createCsvParser();
  return [...parser.push(text), ...parser.end()];
};

/** Reads records from text arriving in pieces, decoding UTF-8 across piece boundaries. */
export async function* readCsvRecords(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string[]> {
  const decoder = new TextDecoder('utf-8');
  const parser = createCsvParser();
  for await (const piece of pieces) {
    yield* parser.push(decoder.decode(piece, { stream: true }));
  }
  yield* parser.push(decoder.decode());
  yield* parser.end();
}

/** A record whose fields are all empty, such as a blank line. */
export const isBlankRecord = (record: readonly string[]) =>
  record.every(field => field.trim() === '');

// A spreadsheet would run these as formulas when the file is opened
const FORMULA_START = /^[=+\-@\t\r]/;
const NUMBER = /^-?\d+([.,]\d+)?([eE][+-]?\d+)?$/;

/**
 * Keeps a spreadsheet from running a field as a formula by putting `'` before it. Negative numbers
 * are left alone. `unprotectField` takes the mark off again when such a file is imported.
 */
export const protectField = (field: string) =>
  FORMULA_START.test(field) && !NUMBER.test(field) ? `'${field}` : field;

export const unprotectField = (field: string) =>
  field.startsWith("'") && FORMULA_START.test(field.slice(1)) ? field.slice(1) : field;

/** One record, with CRLF. Fields are quoted when they must be, and protected from formulas. */
export const formatCsvRecord = (fields: readonly string[]) =>
  `${fields
    .map(protectField)
    .map(field => (/[",\r\n]|^\s|\s$/.test(field) ? `"${field.replaceAll('"', '""')}"` : field))
    .join(',')}\r\n`;

/** Put at the start of a file so spreadsheets read it as UTF-8. */
export const UTF8_BOM = '﻿';

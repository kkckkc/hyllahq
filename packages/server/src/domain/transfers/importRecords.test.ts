import { describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import { cellFingerprint, type InputRecord, openRecords, toJsonLines } from './importRecords';

/** A database holding one file, stored in parts of the given size. */
const fileIn = (text: string, partBytes = 7) => {
  const bytes = new TextEncoder().encode(text);
  return {
    jobFiles: {
      readPart: async (_: string, seq: number) => {
        const start = (seq - 1) * partBytes;
        return start < bytes.byteLength ? bytes.subarray(start, start + partBytes) : null;
      }
    }
  } as unknown as DatabaseAdapter;
};

const readAll = async (
  db: DatabaseAdapter,
  format: 'csv' | 'json',
  columns = ['Name', 'Weight']
) => {
  const records: InputRecord[] = [];
  for await (const record of (await openRecords(db, 'f', format, 'ERP', columns))()) {
    records.push(record);
  }
  return records;
};

describe('openRecords', () => {
  it('reads JSON records one per line, across file parts', async () => {
    const db = fileIn(
      toJsonLines([
        { ERP: 'E-1', Name: 'Stol – ek', Weight: 4.5 },
        { ERP: 12, Name: null },
        { Name: 'Nameless' }
      ])
    );
    expect(await readAll(db, 'json')).toEqual([
      {
        position: 1,
        ref: 'record 1',
        key: 'E-1',
        cells: [
          { kind: 'json', value: 'Stol – ek' },
          { kind: 'json', value: 4.5 }
        ],
        blank: false
      },
      {
        position: 2,
        ref: 'record 2',
        key: '12',
        cells: [{ kind: 'json', value: null }, { kind: 'absent' }],
        blank: false
      },
      {
        position: 3,
        ref: 'record 3',
        key: '',
        cells: [{ kind: 'json', value: 'Nameless' }, { kind: 'absent' }],
        blank: false
      }
    ]);
  });

  it('reads CSV rows numbered as a spreadsheet shows them', async () => {
    const db = fileIn('ERP,Weight,Name\nE-1,4.5,Chair\n,,\n');
    expect(await readAll(db, 'csv')).toEqual([
      {
        position: 2,
        ref: 'row 2',
        key: 'E-1',
        cells: [
          { kind: 'csv', text: 'Chair' },
          { kind: 'csv', text: '4.5' }
        ],
        blank: false
      },
      {
        position: 3,
        ref: 'row 3',
        key: '',
        cells: [
          { kind: 'csv', text: '' },
          { kind: 'csv', text: '' }
        ],
        blank: true
      }
    ]);
  });

  it('stops for good when a CSV file lacks a column', async () => {
    await expect(readAll(fileIn('ERP,Name\n'), 'csv')).rejects.toBeInstanceOf(PermanentJobError);
  });
});

describe('cellFingerprint', () => {
  it('compares a pushed string as the same CSV cell, and tells other values apart', () => {
    expect(cellFingerprint({ kind: 'json', value: '4.5' })).toEqual(
      cellFingerprint({ kind: 'csv', text: '4.5' })
    );
    const fingerprints = [
      cellFingerprint({ kind: 'json', value: 'null' }),
      cellFingerprint({ kind: 'json', value: null }),
      cellFingerprint({ kind: 'absent' }),
      cellFingerprint({ kind: 'json', value: 4.5 })
    ].map(fingerprint => JSON.stringify(fingerprint));
    expect(new Set(fingerprints).size).toBe(4);
  });
});

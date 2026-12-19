import { booleanType } from '@hyllahq/api-types/attributeTypes/boolean';
import { numberFromCell, parseDate } from '@hyllahq/api-types/attributeTypes/values';
import { MODEL_PROPOSAL_MAX_OPTIONS } from '@hyllahq/api-types/modelProposalContract';

const MAX_SAMPLES = 20;
const MAX_SAMPLE_LENGTH = 80;

export type ColumnKind = 'number' | 'date' | 'boolean' | 'text' | 'empty';

/** What a column of a sample holds, for a model to judge it by without seeing every row. */
export type ColumnProfile = {
  column: string;
  /** The share of rows with a value, from 0 to 1 */
  filled: number;
  distinct: number;
  /** Some of its distinct values, cut short */
  samples: string[];
  /** Every distinct value, or null when there are too many for a list of options */
  values: string[] | null;
  longest: number;
  /** What every one of its values can be read as */
  kind: ColumnKind;
  /** The most decimal places of its numbers */
  decimals: number;
};

const reads = (read: (cell: string) => unknown) => (cell: string) => {
  try {
    read(cell);
    return true;
  } catch {
    return false;
  }
};

const kindOf = (values: readonly string[]): ColumnKind => {
  if (values.length === 0) return 'empty';
  // Codes such as 00123 are read as numbers, but would lose their zeros
  if (values.every(reads(numberFromCell)) && !values.some(value => /^0\d/.test(value))) {
    return 'number';
  }
  if (values.every(reads(parseDate))) return 'date';
  return values.every(reads(cell => booleanType.fromCell(cell, {}))) ? 'boolean' : 'text';
};

const decimalsOf = (value: string) => /[.,](\d+)/.exec(value)?.[1]?.length ?? 0;

export const profileColumns = (
  columns: readonly string[],
  rows: readonly (readonly string[])[]
): ColumnProfile[] =>
  columns.map((column, index) => {
    const cells = rows.map(row => (row[index] ?? '').trim()).filter(cell => cell !== '');
    const distinct = [...new Set(cells)];
    const kind = kindOf(distinct);
    return {
      column,
      filled: rows.length === 0 ? 0 : cells.length / rows.length,
      distinct: distinct.length,
      samples: [
        ...new Set(distinct.slice(0, MAX_SAMPLES).map(value => value.slice(0, MAX_SAMPLE_LENGTH)))
      ],
      values: distinct.length <= MODEL_PROPOSAL_MAX_OPTIONS ? distinct : null,
      longest: distinct.reduce((longest, value) => Math.max(longest, value.length), 0),
      kind,
      decimals:
        kind === 'number'
          ? Math.min(
              10,
              distinct.reduce((most, value) => Math.max(most, decimalsOf(value)), 0)
            )
          : 0
    };
  });

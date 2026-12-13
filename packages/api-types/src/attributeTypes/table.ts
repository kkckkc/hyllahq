import type { z } from 'zod';
import { attributeConfigSchemas } from '../attributesContract';
import { validateLength, validateRange, validateTextPattern } from '../validation';
import {
  AttributeValueError,
  CellError,
  defineAttributeType,
  fail,
  type ValidateContext
} from './definition';
import {
  checkOptionCodes,
  DECIMAL_PATTERN,
  isRecord,
  parseDate,
  parseText,
  previousList
} from './values';

type TableColumn = z.infer<typeof attributeConfigSchemas.table>['columns'][number];

const tableCell = (
  column: TableColumn,
  raw: unknown,
  previous: readonly string[],
  rule: ValidateContext['rule']
) => {
  switch (column.kind) {
    case 'text': {
      const value = parseText(raw, 2000);
      rule(validateLength(value.length, undefined, column.max_length));
      rule(validateTextPattern(value, column.pattern));
      return value;
    }
    case 'integer':
      if (typeof raw !== 'number' || !Number.isInteger(raw)) return fail('Expected a whole number');
      rule(validateRange(raw, column.min, column.max));
      return raw;
    case 'decimal':
      if (typeof raw !== 'string' || !DECIMAL_PATTERN.test(raw)) {
        return fail('Expected a decimal string such as "19.90"');
      }
      rule(validateRange(Number(raw), column.min, column.max));
      return raw;
    case 'boolean':
      if (typeof raw !== 'boolean') return fail('Expected true or false');
      return raw;
    case 'date':
      return parseDate(raw);
    case 'select': {
      if (typeof raw !== 'string') return fail('Expected an option code');
      checkOptionCodes(column.options ?? [], [raw], previous);
      return raw;
    }
  }
};

export const tableType = defineAttributeType({
  code: 'table',
  label: 'Table',
  hint: 'Rows of columns',
  configSchema: attributeConfigSchemas.table,
  configChangeProblem: (current, next) => {
    const kept = new Map(next.columns.map(column => [column.code, column.kind]));
    for (const column of current.columns) {
      if (!kept.has(column.code)) return `Column '${column.code}' cannot be removed`;
      if (kept.get(column.code) !== column.kind) {
        return `The kind of column '${column.code}' cannot be changed`;
      }
    }
    return undefined;
  },
  validate: (raw, config, { previous, rule }) => {
    if (!Array.isArray(raw)) return fail('Expected a list of rows');
    const columns = new Map(config.columns.map(column => [column.code, column]));
    const previousRows = Array.isArray(previous) ? previous.filter(isRecord) : [];
    return raw.map((row, index) => {
      if (!isRecord(row)) return fail(`Row ${index + 1}: expected an object`);
      const parsed: Record<string, unknown> = {};
      for (const [code, cell] of Object.entries(row)) {
        const column = columns.get(code);
        if (!column) return fail(`Row ${index + 1}: '${code}' is not a column`);
        if (cell === null || cell === undefined) continue;
        const earlier = previousRows.flatMap(previousRow => previousList(previousRow[code]));
        const broken: string[] = [];
        try {
          parsed[code] = tableCell(column, cell, earlier, message => {
            if (message !== null) broken.push(message);
          });
        } catch (error) {
          if (error instanceof AttributeValueError) {
            return fail(`Row ${index + 1}, ${column.label}: ${error.message}`);
          }
          throw error;
        }
        for (const message of broken) rule(`Row ${index + 1}, ${column.label}: ${message}`);
      }
      for (const column of columns.values()) {
        if (column.required && parsed[column.code] === undefined) {
          fail(`Row ${index + 1}: ${column.label} is required`);
        }
      }
      return parsed;
    });
  },
  normalise: value => value,
  toCell: value => JSON.stringify(value),
  fromCell: cell => {
    try {
      return JSON.parse(cell) as unknown;
    } catch {
      throw new CellError('Expected the rows of the table as JSON');
    }
  },
  display: () => null
});

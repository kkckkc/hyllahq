import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { normalizeMeasurement } from '@hyllahq/api-types/measurementUnits';

/** The part of an attribute that decides what a valid value looks like. */
export type AttributeDefinition = Attribute extends infer A
  ? A extends { type: infer T; config: infer C }
    ? { type: T; config: C }
    : never
  : never;

export type ParsedValue = {
  /** The value in the form that is stored */
  value: unknown;
  /** The number to filter and sort on: the number itself, or a measurement in its base unit */
  number: number | null;
};

export class AttributeValueError extends Error {}

type ParseOptions = {
  /** The value being replaced, so that a retired option that is already set stays valid. */
  previous?: unknown;
};

const fail = (message: string): never => {
  throw new AttributeValueError(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

const text = (value: unknown, maxLength?: number) => {
  if (typeof value !== 'string') return fail('Expected a string');
  if (maxLength !== undefined && value.length > maxLength) {
    fail(`Must be at most ${maxLength} characters`);
  }
  return value;
};

const decimalPlaces = (value: number) => {
  const [, fraction = ''] = value.toFixed(10).replace(/0+$/, '').split('.');
  return fraction.length;
};

const optionCodes = (
  options: readonly { code: string; retired: boolean }[],
  values: readonly string[],
  previous: readonly string[]
) => {
  for (const value of values) {
    const option = options.find(candidate => candidate.code === value);
    if (!option) fail(`'${value}' is not an option`);
    if (option?.retired && !previous.includes(value)) fail(`Option '${value}' is retired`);
  }
};

const currencyDigits = (currency: string) => {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return fail(`'${currency}' is not a currency`);
  }
};

type TableColumn = Extract<AttributeDefinition, { type: 'table' }>['config']['columns'][number];

const tableCell = (column: TableColumn, raw: unknown, previous: readonly string[]) => {
  switch (column.kind) {
    case 'text':
      return text(raw, 2000);
    case 'integer':
      if (typeof raw !== 'number' || !Number.isInteger(raw)) return fail('Expected a whole number');
      return raw;
    case 'decimal':
      if (typeof raw !== 'string' || !DECIMAL_PATTERN.test(raw)) {
        return fail('Expected a decimal string such as "19.90"');
      }
      return raw;
    case 'boolean':
      if (typeof raw !== 'boolean') return fail('Expected true or false');
      return raw;
    case 'date': {
      if (typeof raw !== 'string' || !DATE_PATTERN.test(raw)) return fail('Expected YYYY-MM-DD');
      const parsed = new Date(`${raw}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
        fail('Not a valid date');
      }
      return raw;
    }
    case 'select': {
      if (typeof raw !== 'string') return fail('Expected an option code');
      optionCodes(column.options ?? [], [raw], previous);
      return raw;
    }
  }
};

const previousList = (previous: unknown): string[] =>
  Array.isArray(previous)
    ? previous.filter((item): item is string => typeof item === 'string')
    : typeof previous === 'string'
      ? [previous]
      : [];

/**
 * Checks a raw value against an attribute and returns it in canonical form. Throws
 * `AttributeValueError` with a message fit for users when the value is not valid.
 */
export const parseAttributeValue = (
  attribute: AttributeDefinition,
  raw: unknown,
  { previous }: ParseOptions = {}
): ParsedValue => {
  switch (attribute.type) {
    case 'text':
      return { value: text(raw, attribute.config.max_length), number: null };

    case 'rich_text':
      return { value: text(raw), number: null };

    case 'number': {
      const { decimals, min, max } = attribute.config;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return fail('Expected a number');
      if (decimalPlaces(raw) > decimals) {
        fail(decimals === 0 ? 'Expected a whole number' : `At most ${decimals} decimal places`);
      }
      if (min !== undefined && raw < min) fail(`Must be at least ${min}`);
      if (max !== undefined && raw > max) fail(`Must be at most ${max}`);
      return { value: raw, number: raw };
    }

    case 'measurement': {
      const { family } = attribute.config;
      if (!isRecord(raw) || typeof raw['amount'] !== 'number' || !Number.isFinite(raw['amount'])) {
        return fail('Expected an amount and a unit');
      }
      const unit = raw['unit'];
      if (typeof unit !== 'string') return fail('Expected an amount and a unit');
      let number: number;
      try {
        number = normalizeMeasurement(family, raw['amount'], unit);
      } catch {
        return fail(`'${unit}' is not a ${family} unit`);
      }
      return { value: { amount: raw['amount'], unit }, number };
    }

    case 'select': {
      if (typeof raw !== 'string') return fail('Expected an option code');
      optionCodes(attribute.config.options, [raw], previousList(previous));
      return { value: raw, number: null };
    }

    case 'multi_select': {
      if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string')) {
        return fail('Expected a list of option codes');
      }
      const codes = raw as string[];
      if (new Set(codes).size !== codes.length) fail('Options must not repeat');
      optionCodes(attribute.config.options, codes, previousList(previous));
      return { value: codes, number: null };
    }

    case 'boolean':
      if (typeof raw !== 'boolean') return fail('Expected true or false');
      return { value: raw, number: null };

    case 'date': {
      if (typeof raw !== 'string' || !DATE_PATTERN.test(raw)) return fail('Expected YYYY-MM-DD');
      const parsed = new Date(`${raw}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
        fail('Not a valid date');
      }
      return { value: raw, number: null };
    }

    case 'price': {
      if (!Array.isArray(raw)) return fail('Expected a list of prices');
      const seen = new Set<string>();
      const prices = raw.map(item => {
        if (!isRecord(item)) return fail('Expected an amount and a currency');
        const { amount, currency } = item;
        if (typeof amount !== 'string' || !DECIMAL_PATTERN.test(amount)) {
          return fail('The amount must be a decimal string such as "19.90"');
        }
        if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
          return fail('The currency must be a three-letter upper case code');
        }
        const { currencies } = attribute.config;
        if (currencies && !currencies.includes(currency)) fail(`${currency} is not accepted`);
        if (seen.has(currency)) fail(`There is more than one price in ${currency}`);
        seen.add(currency);
        if ((amount.split('.')[1]?.length ?? 0) > currencyDigits(currency)) {
          fail(`Too many decimals for ${currency}`);
        }
        return { amount, currency };
      });
      return { value: prices, number: null };
    }

    case 'table': {
      if (!Array.isArray(raw)) return fail('Expected a list of rows');
      const columns = new Map(attribute.config.columns.map(column => [column.code, column]));
      const previousRows = Array.isArray(previous) ? previous.filter(isRecord) : [];
      const rows = raw.map((row, index) => {
        if (!isRecord(row)) return fail(`Row ${index + 1}: expected an object`);
        const parsed: Record<string, unknown> = {};
        for (const [code, cell] of Object.entries(row)) {
          const column = columns.get(code);
          if (!column) return fail(`Row ${index + 1}: '${code}' is not a column`);
          if (cell === null || cell === undefined) continue;
          const earlier = previousRows.flatMap(previousRow => previousList(previousRow[code]));
          try {
            parsed[code] = tableCell(column, cell, earlier);
          } catch (error) {
            if (error instanceof AttributeValueError) {
              return fail(`Row ${index + 1}, ${column.label}: ${error.message}`);
            }
            throw error;
          }
        }
        for (const column of columns.values()) {
          if (column.required && parsed[column.code] === undefined) {
            fail(`Row ${index + 1}: ${column.label} is required`);
          }
        }
        return parsed;
      });
      return { value: rows, number: null };
    }

    case 'entity_reference': {
      const { multiple } = attribute.config;
      const ids = multiple ? raw : [raw];
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || id === '')) {
        return fail(multiple ? 'Expected a list of entity ids' : 'Expected an entity id');
      }
      if (new Set(ids).size !== ids.length) fail('Entities must not repeat');
      return { value: multiple ? ids : ids[0], number: null };
    }

    case 'asset_reference': {
      const id = text(raw, 200);
      if (id === '') fail('Expected an asset id');
      return { value: id, number: null };
    }
  }
};

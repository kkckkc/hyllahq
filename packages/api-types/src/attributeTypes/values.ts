import { CellError, fail, type SearchEntry } from './definition';
import { CSV_LIST_SEPARATOR } from '../transfersContract';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const parseText = (value: unknown, maxLength?: number) => {
  if (typeof value !== 'string') return fail('Expected a string');
  if (maxLength !== undefined && value.length > maxLength) {
    fail(`Must be at most ${maxLength} characters`);
  }
  return value;
};

/** A calendar date as YYYY-MM-DD */
export const parseDate = (value: unknown) => {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return fail('Expected YYYY-MM-DD');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    fail('Not a valid date');
  }
  return value;
};

export const checkOptionCodes = (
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

export const previousList = (previous: unknown): string[] =>
  Array.isArray(previous)
    ? previous.filter((item): item is string => typeof item === 'string')
    : typeof previous === 'string'
      ? [previous]
      : [];

export const optionsChangeProblem = <Config extends { options: readonly { code: string }[] }>(
  current: Config,
  next: Config
) => {
  const kept = new Set(next.options.map(option => option.code));
  const removed = current.options.filter(option => !kept.has(option.code));
  return removed.length > 0
    ? `Options cannot be removed, retire them instead: ${removed.map(o => o.code).join(', ')}`
    : undefined;
};

export const optionLabel = (options: readonly { code: string; label: string }[], code: unknown) =>
  options.find(option => option.code === code)?.label ?? String(code);

export const listFromCell = (cell: string) =>
  cell
    .split(CSV_LIST_SEPARATOR)
    .map(item => item.trim())
    .filter(item => item !== '');

const NUMBER = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

export const numberFromCell = (text: string) => {
  const trimmed = text.trim();
  if (!NUMBER.test(trimmed)) throw new CellError(`'${text}' is not a number`);
  return Number(trimmed.replace(',', '.'));
};

/** The cell of a value that needs no form of its own: lists are separated by `|`. */
export const plainCell = (value: unknown) =>
  Array.isArray(value) ? value.join(CSV_LIST_SEPARATOR) : String(value);

export const textDisplay = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : null;

/** The search entries of a value whose type does not say otherwise, going by its shape. */
export const defaultSearchEntries = (value: unknown, number: number | null): SearchEntry[] => {
  if (typeof value === 'string') return [{ key: value, text: value }];
  if (typeof value === 'boolean') return [{ key: String(value), text: null }];
  if (Array.isArray(value)) {
    return value.filter(item => typeof item === 'string').map(item => ({ key: item, text: null }));
  }
  // Numbers and measurements; prices and tables are not searched
  return number === null ? [] : [{ key: null, text: null }];
};

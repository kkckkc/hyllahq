import { CSV_LIST_SEPARATOR } from '@hyllahq/api-types/transfersContract';
import { unprotectField } from './csv';

/** A cell that cannot be read as a value of its attribute. */
export class CellError extends Error {}

type AttributeShape = { type: string; config: unknown };

const list = (cell: string) =>
  cell
    .split(CSV_LIST_SEPARATOR)
    .map(item => item.trim())
    .filter(item => item !== '');

const NUMBER = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

const toNumber = (text: string) => {
  const trimmed = text.trim();
  if (!NUMBER.test(trimmed)) throw new CellError(`'${text}' is not a number`);
  return Number(trimmed.replace(',', '.'));
};

const BOOLEANS: Record<string, boolean> = {
  true: true,
  false: false,
  yes: true,
  no: false,
  '1': true,
  '0': false
};

const isMultiple = (attribute: AttributeShape) =>
  (attribute.config as { multiple?: boolean } | null)?.multiple === true;

/**
 * The value a cell gives an attribute, in the form the value API takes; the attribute's own rules
 * are checked when it is set. Lists are separated by `|`; a measurement is `12.5 kg`; prices are
 * `19.90 EUR|21.00 USD`; a table is JSON. Call only for a cell that is not empty.
 */
export const cellToValue = (attribute: AttributeShape, raw: string): unknown => {
  const cell = unprotectField(raw);
  switch (attribute.type) {
    case 'number':
      return toNumber(cell);
    case 'boolean': {
      const value = BOOLEANS[cell.trim().toLowerCase()];
      if (value === undefined) throw new CellError(`'${cell}' is not true or false`);
      return value;
    }
    case 'multi_select':
      return list(cell);
    case 'entity_reference':
      return isMultiple(attribute) ? list(cell) : cell.trim();
    case 'measurement': {
      const match = /^\s*(\S+)\s+(\S+)\s*$/.exec(cell);
      if (!match) throw new CellError(`'${cell}' is not an amount and a unit, e.g. 12.5 kg`);
      return { amount: toNumber(match[1] as string), unit: match[2] };
    }
    case 'price':
      return list(cell).map(item => {
        const match = /^(\S+)\s+([A-Za-z]{3})$/.exec(item);
        if (!match)
          throw new CellError(`'${item}' is not an amount and a currency, e.g. 19.90 EUR`);
        return {
          amount: (match[1] as string).replace(',', '.'),
          currency: match[2]
        };
      });
    case 'table':
      try {
        return JSON.parse(cell);
      } catch {
        throw new CellError('Expected the rows of the table as JSON');
      }
    case 'select':
    case 'date':
    case 'asset_reference':
      return cell.trim();
    default:
      return cell;
  }
};

/** The cell for a value, as `cellToValue` reads it back. */
export const valueToCell = (attribute: AttributeShape, value: unknown): string => {
  if (value === null || value === undefined) return '';
  switch (attribute.type) {
    case 'measurement': {
      const { amount, unit } = value as { amount: number; unit: string };
      return `${amount} ${unit}`;
    }
    case 'price':
      return (value as { amount: string; currency: string }[])
        .map(({ amount, currency }) => `${amount} ${currency}`)
        .join(CSV_LIST_SEPARATOR);
    case 'table':
      return JSON.stringify(value);
    default:
      return Array.isArray(value) ? value.join(CSV_LIST_SEPARATOR) : String(value);
  }
};

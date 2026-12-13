import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { plainCell } from '@hyllahq/api-types/attributeTypes/values';
import { unprotectField } from './csv';

type AttributeShape = { type: string; config: unknown };

/**
 * The value a cell gives an attribute, in the form the value API takes; the attribute's own rules
 * are checked when it is set. Each type reads its own cells: lists are separated by `|`, a
 * measurement is `12.5 kg`, prices are `19.90 EUR|21.00 USD` and a table is JSON. Call only for a
 * cell that is not empty.
 */
export const cellToValue = (attribute: AttributeShape, raw: string): unknown => {
  const cell = unprotectField(raw);
  const type = findAttributeType(attribute.type);
  return type ? type.fromCell(cell, attribute.config) : cell;
};

/** The cell for a value, as `cellToValue` reads it back. */
export const valueToCell = (attribute: AttributeShape, value: unknown): string => {
  if (value === null || value === undefined) return '';
  const type = findAttributeType(attribute.type);
  if (type) return type.toCell(value, attribute.config);
  // The type is no longer installed
  return typeof value === 'object' && !Array.isArray(value)
    ? JSON.stringify(value)
    : plainCell(value);
};

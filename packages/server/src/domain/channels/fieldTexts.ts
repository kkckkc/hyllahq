/**
 * The text of a field where it is another than that of the value that is sent, such as the label of
 * an option: of the whole value, of each item of a list, or of the cells of each row of a table.
 */
export type FieldText = string | string[] | Record<string, string>[];

/** The texts of a row, by the field they are of. */
export type FieldTexts = Record<string, FieldText>;

/** A sent value as it reads in a text; empty for one that has none, such as a table. */
export const sentText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value
      .map(sentText)
      .filter(text => text !== '')
      .join(', ');
  }
  if (typeof value !== 'object') return String(value);
  // A price or a measurement
  const { amount, currency, unit } = value as Record<string, unknown>;
  const measure = currency ?? unit;
  return amount === undefined || measure === undefined ? '' : `${amount} ${measure}`;
};

import type { AttributeDb } from '../attributes/db/attributesDatabase';

const quote = (cell: string) => (/[",\n\r;]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

/** The header of the file template: the record, and a column for each value asked for. */
export const templateColumns = (
  attributes: readonly Pick<AttributeDb, 'id' | 'code' | 'localizable'>[],
  locales: readonly string[]
) => {
  const columns: { attribute_id: string; locale: string; header: string }[] = [];
  for (const attribute of attributes) {
    if (attribute.localizable) {
      for (const locale of locales) {
        columns.push({
          attribute_id: attribute.id,
          locale,
          header: `${attribute.code} [${locale}]`
        });
      }
    } else {
      columns.push({ attribute_id: attribute.id, locale: '*', header: attribute.code });
    }
  }
  return columns;
};

/** A CSV with a row per record asked for, to be filled in and sent back. */
export const templateCsv = (
  attributes: readonly Pick<AttributeDb, 'id' | 'code' | 'localizable'>[],
  locales: readonly string[],
  products: readonly { id: string; title: string }[]
) => {
  const columns = templateColumns(attributes, locales);
  const rows = [
    ['id', 'title', ...columns.map(column => column.header)],
    ...products.map(product => [product.id, product.title, ...columns.map(() => '')])
  ];
  return `${rows.map(row => row.map(quote).join(',')).join('\r\n')}\r\n`;
};

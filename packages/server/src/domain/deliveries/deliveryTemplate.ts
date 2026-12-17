import type { DeliveryFormat, DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import type { ExportedEntity } from '../variants/flattenExport';

/** Why the names cannot be the fields of one JSON object, or null. Dots make nested objects. */
export const jsonNameProblem = (columns: readonly DeliveryTemplateColumn[]) => {
  const names = new Set(columns.map(column => column.name));
  for (const name of names) {
    const path = name.split('.');
    if (path.some(part => part === '' || part === '__proto__')) {
      return `${name} cannot be used as a JSON field name`;
    }
    for (let end = 1; end < path.length; end++) {
      const parent = path.slice(0, end).join('.');
      if (names.has(parent)) return `${parent} cannot hold both a value and ${name}`;
    }
  }
  return null;
};

type Source = DeliveryTemplateColumn['source'];
type Row = Pick<ExportedEntity, 'values' | 'category'> & {
  entity_id?: string;
  level?: number | null;
};

/** What a column holds for a record, or undefined when the record has nothing there. */
export const columnValue = (source: Source, row: Row): unknown => {
  switch (source.type) {
    case 'field':
      return Object.hasOwn(row.values, source.field) ? row.values[source.field] : undefined;
    case 'entity_id':
      return row.entity_id;
    case 'level':
      return row.level;
    case 'category_id':
      return row.category?.external_id;
    case 'category_path':
      return row.category?.path.join(' > ');
    case 'text':
      return source.value;
  }
};

const setPath = (object: Record<string, unknown>, path: readonly string[], value: unknown) => {
  const [head, ...rest] = path as [string, ...string[]];
  if (rest.length === 0) {
    object[head] = value;
    return;
  }
  if (!Object.hasOwn(object, head)) object[head] = {};
  setPath(object[head] as Record<string, unknown>, rest, value);
};

/**
 * The object the columns make of a record, in their order. Fields the record has no value for are
 * left out. In JSON a dotted name is a nested field; in CSV a name is kept as it is written.
 */
export const applyTemplate = (
  columns: readonly DeliveryTemplateColumn[],
  row: Row,
  format: DeliveryFormat
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const { name, source } of columns) {
    const value = columnValue(source, row);
    if (value === undefined) continue;
    setPath(result, format === 'json' ? name.split('.') : [name], value);
  }
  return result;
};

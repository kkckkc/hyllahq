import type { DeliveryFormat, DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { filledTemplate } from './columnTemplate';
import { assetsValue } from './assetValues';
import { type LinkForm, linkValue } from './linkValues';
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
type Row = Pick<ExportedEntity, 'values' | 'category' | 'links' | 'texts' | 'assets'> & {
  entity_id?: string;
  level?: number | null;
};

/**
 * What a column holds for a record, or undefined when the record has nothing there. The links of the
 * row are to be in its values already; `form` is for the columns that take a part of one.
 */
export const columnValue = (source: Source, row: Row, form: LinkForm): unknown => {
  switch (source.type) {
    case 'field':
      if (source.part !== undefined && row.links && Object.hasOwn(row.links, source.field)) {
        return linkValue(row.links[source.field]!, form, source.part);
      }
      // Rows from before links were kept have only the id
      if (source.part !== undefined && source.part !== 'id') return undefined;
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
    case 'template':
      return filledTemplate(source, row);
    case 'assets':
      return assetsValue(source, row.assets, form);
    case 'automatic':
      // Goes by the name of its column, which `sourceOfColumn` looks at
      return undefined;
  }
};

/** Where a column takes its values from, once one that nobody chose a source for goes by its name. */
export const sourceOfColumn = ({ name, source }: DeliveryTemplateColumn): Source =>
  source.type === 'automatic' ? { type: 'field', field: name } : source;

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
 * left out. In JSON a dotted name is a nested field; in CSV a name is kept as it is written. The
 * values of a rollback are JSON in CSV files too, which `form` is for.
 */
export const applyTemplate = (
  columns: readonly DeliveryTemplateColumn[],
  row: Row,
  format: DeliveryFormat,
  form: LinkForm = format === 'csv' ? 'csv' : 'json'
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const column of columns) {
    const { name } = column;
    const value = columnValue(sourceOfColumn(column), row, form);
    if (value === undefined) continue;
    setPath(result, format === 'json' ? name.split('.') : [name], value);
  }
  return result;
};

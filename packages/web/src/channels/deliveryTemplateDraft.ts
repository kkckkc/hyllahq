import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  type DeliveryTarget,
  type DeliveryTemplateColumn,
  MAX_DELIVERY_COLUMNS
} from '@hyllahq/api-types/deliveriesContract';

export type ColumnType = DeliveryTemplateColumn['source']['type'];
export type ColumnRow = {
  id: string;
  name: string;
  type: ColumnType;
  field: string;
  value: string;
};

export const columnRow = (values: Partial<ColumnRow> = {}): ColumnRow => ({
  id: crypto.randomUUID(),
  name: '',
  type: 'field',
  field: '',
  value: '',
  ...values
});

export const columnRowsOf = (template: DeliveryTemplateColumn[] | null) =>
  (template ?? []).map(({ name, source }) => columnRow({ name, ...source }));

export const templateOf = (rows: ColumnRow[]): DeliveryTemplateColumn[] =>
  rows.map(({ name, type, field, value }) => ({
    name,
    source: type === 'field' ? { type, field } : type === 'text' ? { type, value } : { type }
  }));

/** Where the channel takes the value of a field from. */
export type FieldOrigin =
  | { type: 'template'; template: string }
  | { type: 'mapping'; attribute: string; field: string }
  | { type: 'attribute'; attribute: string };

/** A field of the channel export: its key there, what to call it, and a name for its column. */
export type ExportField = { key: string; label: string; name: string; origin: FieldOrigin };

/**
 * The fields a channel's export can hold: its templated fields, and each attribute under the
 * channel's name for it, or under its id when it has none.
 */
export const exportFieldsOf = (channel: Channel, attributes: Attribute[]): ExportField[] => {
  const templated = channel.templates.map(({ target_field }) => target_field);
  const mapped = new Map(
    channel.attribute_mappings.map(mapping => [mapping.attribute_id, mapping.target_field])
  );
  return [
    ...channel.templates.map(({ target_field: field, template }) => ({
      key: field,
      label: field,
      name: field,
      origin: { type: 'template' as const, template }
    })),
    ...attributes.flatMap(attribute => {
      const target = mapped.get(attribute.id);
      const key = target ?? attribute.id;
      // A template owns its field
      if (templated.includes(key) || (attribute.archived && target === undefined)) return [];
      return [
        {
          key,
          label: target === undefined ? attribute.label : `${attribute.label} (${target})`,
          // Dots nest in JSON, so the one in a plugin's attribute code is replaced
          name: target ?? attribute.code.replaceAll('.', '_'),
          origin:
            target === undefined
              ? { type: 'attribute' as const, attribute: attribute.label }
              : { type: 'mapping' as const, attribute: attribute.label, field: target }
        }
      ];
    })
  ];
};

/** Whether a target sends, checks or updates a field of the channel by its name. */
export const usesField = (
  {
    output_template,
    validation_rules,
    amazon,
    fast_path
  }: Pick<DeliveryTarget, 'output_template' | 'validation_rules' | 'amazon' | 'fast_path'>,
  field: string
) =>
  [
    ...(output_template ?? []).map(({ source }) => (source.type === 'field' ? source.field : null)),
    ...validation_rules.map(rule => rule.field),
    amazon?.sku_field,
    amazon?.price_field,
    amazon?.stock_field,
    ...(fast_path?.fields ?? []),
    ...(fast_path?.key_fields ?? [])
  ].includes(field);

/** The rows with a column added for every field that has none yet, up to the limit. */
export const withAllFields = (rows: ColumnRow[], fields: ExportField[]) => {
  const used = new Set(rows.filter(row => row.type === 'field').map(row => row.field));
  const names = new Set(rows.map(row => row.name));
  const added: ColumnRow[] = [];
  for (const { key, name } of fields) {
    if (used.has(key) || names.has(name)) continue;
    used.add(key);
    names.add(name);
    added.push(columnRow({ name, field: key }));
  }
  return [...rows, ...added].slice(0, MAX_DELIVERY_COLUMNS);
};

/** The columns whose field the channel no longer has, so that they get no values. */
export const brokenColumns = (rows: readonly ColumnRow[], fields: readonly ExportField[]) =>
  rows.filter(
    row => row.type === 'field' && row.field !== '' && !fields.some(({ key }) => key === row.field)
  );

/**
 * The fields that a file could have a column for but has not: those with a name that its format
 * knows, or, for a file without set names, those that were given a name in the channel.
 */
export const suggestedColumns = (
  rows: readonly ColumnRow[],
  fields: readonly ExportField[],
  names: readonly string[] | null
) =>
  fields.filter(
    ({ key, name, origin }) =>
      (names === null ? origin.type !== 'attribute' : names.includes(name)) &&
      !rows.some(row => row.name === name || (row.type === 'field' && row.field === key))
  );

/** The rows with one of them where another is. */
export const moveColumn = (rows: readonly ColumnRow[], id: string, to: number) => {
  const next = [...rows];
  const from = next.findIndex(row => row.id === id);
  if (from !== -1) next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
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

/** A field of the channel export: its key there, what to call it, and a name for its column. */
export type ExportField = { key: string; label: string; name: string };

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
    ...templated.map(field => ({ key: field, label: field, name: field })),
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
          name: target ?? attribute.code.replaceAll('.', '_')
        }
      ];
    })
  ];
};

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

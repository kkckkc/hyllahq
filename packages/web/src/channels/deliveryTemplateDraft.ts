import { attributeFieldName } from '@hyllahq/api-types/attributeFieldName';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { fieldsOfTemplate, renameFields } from '@hyllahq/api-types/channelTemplate';
import type { TemplateLimit } from '@hyllahq/api-types/templateLimit';
import type { AssetsSource, LinkPart } from '@hyllahq/api-types/deliveryColumns';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  type DeliveryTarget,
  type DeliveryTemplateColumn,
  MAX_DELIVERY_COLUMNS
} from '@hyllahq/api-types/deliveriesContract';

/** Where a column takes its values from; `none` for an attribute that is shown but not in the file. */
export type ColumnType = DeliveryTemplateColumn['source']['type'] | 'none';
/** Which assets a column has, and what of them. */
export type AssetChoice = Omit<AssetsSource, 'type'>;

export type ColumnRow = {
  id: string;
  name: string;
  type: ColumnType;
  field: string;
  value: string;
  /** The only part to send of a link; null for all of it */
  part: LinkPart | null;
  /** A text of several fields, which it reads by their keys */
  template: string;
  /** The most the text of the template can hold; null for any length */
  limit: TemplateLimit | null;
  /** For a column of assets */
  assets: AssetChoice;
};

export const columnRow = (values: Partial<ColumnRow> = {}): ColumnRow => ({
  id: crypto.randomUUID(),
  name: '',
  type: 'field',
  field: '',
  value: '',
  part: null,
  template: '',
  limit: null,
  assets: {},
  ...values
});

export const columnRowsOf = (template: DeliveryTemplateColumn[] | null) =>
  (template ?? []).map(({ name, source }) => {
    if (source.type !== 'assets') return columnRow({ name, ...source });
    const { type, ...assets } = source;
    return columnRow({ name, type, assets });
  });

/** The rows without parts of links, for a format that takes links as ids. */
export const withoutLinkParts = (rows: ColumnRow[]) => rows.map(row => ({ ...row, part: null }));

/** Whether attributes nested in one, as `price.amount` is in `price`, have columns of their own. */
export const hasParts = (rows: readonly ColumnRow[], name: string) =>
  rows.some(row => row.type !== 'none' && row.name.startsWith(`${name}.`));

export const templateOf = (rows: readonly ColumnRow[]): DeliveryTemplateColumn[] =>
  rows.flatMap((row): DeliveryTemplateColumn[] => {
    const { name, type, field, value, part, template, limit, assets } = row;
    switch (type) {
      case 'none':
        return [];
      case 'field':
        return [{ name, source: { type, field, ...(part === null ? {} : { part }) } }];
      case 'text':
        return [{ name, source: { type, value } }];
      case 'template':
        return [{ name, source: { type, template, ...(limit === null ? {} : { limit }) } }];
      case 'assets':
        return [{ name, source: { type, ...assets } }];
      case 'automatic':
        // Its parts take its place
        return hasParts(rows, name) ? [] : [{ name, source: { type } }];
      default:
        return [{ name, source: { type } }];
    }
  });

/** The fields of the channel that a column takes its values from. */
export const fieldsOfColumn = ({ name, source }: DeliveryTemplateColumn): string[] => {
  if (source.type === 'field') return [source.field];
  if (source.type === 'template') return fieldsOfTemplate(source.template);
  return source.type === 'automatic' ? [name] : [];
};

/** Where the channel takes the value of a field from. */
export type FieldOrigin =
  | { type: 'template'; template: string }
  | { type: 'mapping'; attribute: string; field: string }
  | { type: 'attribute'; attribute: string };

/** What a field links to, for one that does. */
export type LinkTarget = 'record' | 'asset';

/** The parts a column can take of a link, besides all of it. */
export const LINK_TARGET_PARTS: Record<LinkTarget, readonly LinkPart[]> = {
  record: ['name', 'identifier', 'id'],
  asset: ['url', 'id']
};

const LINK_TARGETS: Record<string, LinkTarget> = {
  entity_reference: 'record',
  asset_reference: 'asset'
};

/** A field of the channel export: its key there, what to call it, and a name for its column. */
export type ExportField = {
  key: string;
  label: string;
  name: string;
  origin: FieldOrigin;
  /** The type of its value, which for a templated field is a text */
  type: string;
  config?: unknown;
  linksTo?: LinkTarget;
};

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
      origin: { type: 'template' as const, template },
      type: 'text'
    })),
    ...attributes.flatMap(attribute => {
      const target = mapped.get(attribute.id);
      const key = target ?? attribute.id;
      const linksTo = LINK_TARGETS[attribute.type];
      // A template owns its field
      if (templated.includes(key) || (attribute.archived && target === undefined)) return [];
      return [
        {
          key,
          label: target === undefined ? attribute.label : `${attribute.label} (${target})`,
          name: target ?? attributeFieldName(attribute.code),
          origin:
            target === undefined
              ? { type: 'attribute' as const, attribute: attribute.label }
              : { type: 'mapping' as const, attribute: attribute.label, field: target },
          type: attribute.type,
          config: attribute.config,
          ...(linksTo && { linksTo })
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
    ...(output_template ?? []).flatMap(fieldsOfColumn),
    ...validation_rules.flatMap(rule => (rule.of === 'column' ? [] : [rule.field])),
    amazon?.sku_field,
    amazon?.price_field,
    amazon?.stock_field,
    ...(fast_path?.fields ?? []),
    ...(fast_path?.key_fields ?? [])
  ].includes(field);

/** The rows with a column added for every field that has none yet, up to the limit. */
export const withAllFields = (rows: readonly ColumnRow[], fields: ExportField[]) => {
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

/** The fields that a column reads and that the channel no longer has. */
export const goneFields = (row: ColumnRow, fields: readonly ExportField[]) => {
  const read =
    row.type === 'field' && row.field !== ''
      ? [row.field]
      : row.type === 'template'
        ? fieldsOfTemplate(row.template)
        : [];
  return read.filter(field => !fields.some(({ key }) => key === field));
};

/** The columns that lack a field which the channel no longer has. */
export const brokenColumns = (rows: readonly ColumnRow[], fields: readonly ExportField[]) =>
  rows.filter(row => goneFields(row, fields).length > 0);

/**
 * What a template calls each field, by its key. An attribute without a name in the channel has an
 * id for its key, and goes by the name of its column unless another field has that name too.
 */
export const fieldNames = (fields: readonly ExportField[]): ReadonlyMap<string, string> =>
  new Map(
    fields.map(({ key, name }) => {
      const isTaken = fields.some(
        other => other.key !== key && (other.key === name || other.name === name)
      );
      return [key, isTaken ? key : name];
    })
  );

/** A template as it is shown, with names instead of ids. */
export const shownTemplate = (template: string, fields: readonly ExportField[]) => {
  const names = fieldNames(fields);
  return renameFields(template, key => names.get(key) ?? key);
};

/** A template that was typed as it is saved, by the keys of its fields. */
export const storedTemplate = (text: string, fields: readonly ExportField[]) => {
  const keys = new Map([...fieldNames(fields)].map(([key, name]) => [name, key]));
  return renameFields(text, name => keys.get(name) ?? name);
};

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

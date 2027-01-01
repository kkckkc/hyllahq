import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { NON_TEMPLATE_TYPES, VALUE_MAPPED_TYPES } from '@hyllahq/api-types/channelMappings';
import {
  parseTemplate,
  renderTemplate,
  type TemplateReference,
  type TemplateValues
} from '@hyllahq/api-types/channelTemplate';
import { convertMeasurement, type MeasurementFamily } from '@hyllahq/api-types/measurementUnits';
import { limitText } from '@hyllahq/api-types/templateLimit';
import { type FieldText, type FieldTexts, sentText } from './fieldTexts';
import type { ChannelAttributeMapping, ChannelDb } from '../locales/db/localesDatabase';

export type ShapedAttribute = { code: string; type: string; config: unknown };

type Shaping = Pick<ChannelDb, 'currency_codes' | 'attribute_mappings' | 'templates'>;
type Measurement = { amount: number; unit: string };
type Price = { amount: string; currency: string };

/** The first override along the locales, which are the export's and then its fallbacks. */
const overrideFor = <T>(
  overrides: Record<string, T>,
  locales: readonly string[],
  take: (override: T) => string | undefined = override => override as string
) => {
  for (const locale of locales) {
    const override = Object.hasOwn(overrides, locale) ? overrides[locale] : undefined;
    const taken = override === undefined ? undefined : take(override);
    if (taken !== undefined) return taken;
  }
  return undefined;
};

const entryOf = (map: Record<string, string>, key: string) =>
  Object.hasOwn(map, key) ? map[key] : undefined;

/** What the channel calls a value, or undefined when it takes it as it is. */
const mappedValue = (
  value: unknown,
  mapping: ChannelAttributeMapping | undefined,
  locales: readonly string[]
) => {
  if (mapping === undefined) return undefined;
  const key = String(value);
  return (
    overrideFor(mapping.locale_value_maps, locales, map => entryOf(map, key)) ??
    entryOf(mapping.value_map, key)
  );
};

const converted = (
  value: unknown,
  attribute: ShapedAttribute,
  mapping: ChannelAttributeMapping
) => {
  if (attribute.type !== 'measurement' || mapping.unit === null) return value;
  const { amount, unit } = value as Measurement;
  const { family } = attribute.config as { family: MeasurementFamily };
  const result = convertMeasurement(family, amount, unit, mapping.unit);
  return {
    amount: mapping.decimals === null ? result : Number(result.toFixed(mapping.decimals)),
    unit: mapping.unit
  };
};

/** A value shaped by its type, converted and replaced as the channel wants it. */
const transformValue = (
  value: unknown,
  channel: Shaping,
  attribute: ShapedAttribute | undefined,
  mapping: ChannelAttributeMapping | undefined,
  locales: readonly string[]
) => {
  if (attribute === undefined) return value;
  const type = findAttributeType(attribute.type);
  const shaped = type?.forChannel ? type.forChannel(value, channel) : value;
  if (mapping === undefined) return shaped;
  if (!VALUE_MAPPED_TYPES.includes(attribute.type)) return converted(shaped, attribute, mapping);
  const replace = (item: unknown) => mappedValue(item, mapping, locales) ?? item;
  return Array.isArray(shaped) ? shaped.map(replace) : replace(shaped);
};

/** The text of each option of a multi-select, with the channel's own names for them. */
const optionTexts = (
  value: unknown,
  attribute: ShapedAttribute,
  mapping: ChannelAttributeMapping | undefined,
  locales: readonly string[]
) =>
  (value as string[]).map(
    item =>
      mappedValue(item, mapping, locales) ??
      findAttributeType(attribute.type)?.display([item], attribute.config) ??
      item
  );

/** A value as it reads in a templated field. `shaped` is what the channel is sent. */
const textOf = (
  value: unknown,
  shaped: unknown,
  attribute: ShapedAttribute,
  mapping: ChannelAttributeMapping | undefined,
  locales: readonly string[]
): string => {
  const type = findAttributeType(attribute.type);
  if (type === undefined || NON_TEMPLATE_TYPES.includes(attribute.type)) return '';
  const textOfItem = (item: unknown) =>
    (VALUE_MAPPED_TYPES.includes(attribute.type)
      ? mappedValue(item, mapping, locales)
      : undefined) ??
    type.prose?.(item, attribute.config) ??
    type.display(item, attribute.config) ??
    type.toCell(item, attribute.config);

  switch (attribute.type) {
    case 'measurement': {
      const { amount, unit } = shaped as Measurement;
      return `${amount} ${unit}`;
    }
    case 'price':
      return (shaped as Price[]).map(({ amount, currency }) => `${amount} ${currency}`).join(', ');
    case 'multi_select':
      // Each option on its own, so that mapped and unmapped ones can be mixed
      return optionTexts(value, attribute, mapping, locales).join(', ');
    default:
      return textOfItem(value);
  }
};

/** A value as a channel reads it in text, with its own names for options and its units. */
export const channelText = (
  value: unknown,
  channel: Shaping,
  attributeId: string,
  attribute: ShapedAttribute,
  locales: readonly string[] = []
) => {
  const mapping = channel.attribute_mappings.find(item => item.attribute_id === attributeId);
  const shaped = transformValue(value, channel, attribute, mapping, locales);
  return textOf(value, shaped, attribute, mapping, locales);
};

type TableConfig = { columns: { code: string; kind: string; options?: unknown }[] };

/** The attribute types whose texts the cells of a table have; the others read as they are. */
const CELL_TYPES: Record<string, string> = { select: 'select', boolean: 'boolean', date: 'date' };

/** The text of one cell of a table; empty when the row has none. */
const cellText = (row: unknown, column: string | undefined, config: unknown) => {
  const { columns = [] } = (config ?? {}) as Partial<TableConfig>;
  const found = columns.find(({ code }) => code === column);
  const cell = found && (row as Record<string, unknown> | undefined)?.[found.code];
  if (found === undefined || cell === undefined || cell === null) return '';
  const type = findAttributeType(CELL_TYPES[found.kind] ?? '');
  return type?.display(cell, { options: found.options ?? [] }) ?? String(cell);
};

type TemplateInput = {
  value: unknown;
  /** The value as the channel is sent it, or as it is without a channel */
  shaped: unknown;
  attribute: ShapedAttribute;
  mapping?: ChannelAttributeMapping | undefined;
};

/** What a template reads, from the value of each attribute code; undefined for one without. */
const templateValues = (
  inputOf: (code: string) => TemplateInput | undefined,
  locales: readonly string[]
): TemplateValues => {
  /** The texts of a list; null for a value that is not one */
  const listOf = (
    { value, attribute, mapping }: TemplateInput,
    column: string | undefined
  ): string[] | null => {
    if (!Array.isArray(value)) return null;
    if (attribute.type === 'table') {
      return value.map(row => cellText(row, column, attribute.config));
    }
    return attribute.type === 'multi_select'
      ? optionTexts(value, attribute, mapping, locales)
      : null;
  };
  const text = ({ code, index, column }: TemplateReference) => {
    const input = inputOf(code);
    if (input === undefined) return undefined;
    if (typeof index === 'number') return listOf(input, column)?.[index];
    return textOf(input.value, input.shaped, input.attribute, input.mapping, locales);
  };
  return {
    text,
    items: ref => {
      const input = typeof ref.index === 'number' ? undefined : inputOf(ref.code);
      return (input && listOf(input, ref.column)) ?? [text(ref) ?? ''];
    }
  };
};

/** What a template that no channel shapes reads, such as that of a derivation rule. */
export const plainTemplateValues = (
  inputOf: (code: string) => { value: unknown; attribute: ShapedAttribute } | undefined
): TemplateValues =>
  templateValues(code => {
    const input = inputOf(code);
    return input && { ...input, shaped: input.value };
  }, []);

/**
 * What a channel is sent of a record. Values are shaped, converted and replaced as the channel
 * says and keyed by its field names, an unmapped attribute by its id. Templated fields are filled
 * from the same values, so they hold nothing the values do not.
 */
export const shapeForChannel = (
  values: Record<string, unknown>,
  channel: Shaping,
  attributes: ReadonlyMap<string, ShapedAttribute>,
  locales: readonly string[] = []
): Record<string, unknown> => {
  const mappings = new Map(channel.attribute_mappings.map(m => [m.attribute_id, m]));
  const fields: [string, unknown][] = [];
  const inputs = new Map<string, TemplateInput>();
  for (const [attributeId, value] of Object.entries(values)) {
    const attribute = attributes.get(attributeId);
    const mapping = mappings.get(attributeId);
    const shaped = transformValue(value, channel, attribute, mapping, locales);
    fields.push([mapping?.target_field ?? attributeId, shaped]);
    if (attribute !== undefined) {
      inputs.set(attribute.code, { value, shaped, attribute, mapping });
    }
  }

  const result = Object.fromEntries(fields);
  const read = templateValues(code => inputs.get(code), locales);
  for (const { target_field, template, locale_templates, limit } of channel.templates) {
    const text = limitText(
      renderTemplate(parseTemplate(overrideFor(locale_templates, locales) ?? template), read),
      limit
    );
    // A template owns its field, also when it has nothing to put there
    if (text === '') delete result[target_field];
    else result[target_field] = text;
  }
  return result;
};

const isSame = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((text, index) => text === b[index]);

/** The text of a value where the value that is sent does not tell it. */
const ownText = (
  { value, shaped, attribute, mapping }: TemplateInput,
  locales: readonly string[]
): FieldText | undefined => {
  if (attribute.type === 'table') {
    const { columns = [] } = (attribute.config ?? {}) as Partial<TableConfig>;
    const rows = (value as Record<string, unknown>[]).map(row =>
      Object.fromEntries(
        columns.flatMap(({ code }) => {
          const text = cellText(row, code, attribute.config);
          return text === sentText(row[code]) ? [] : [[code, text]];
        })
      )
    );
    return rows.some(row => Object.keys(row).length > 0) ? rows : undefined;
  }
  if (NON_TEMPLATE_TYPES.includes(attribute.type)) return undefined;
  if (attribute.type === 'multi_select') {
    const texts = optionTexts(value, attribute, mapping, locales);
    return isSame(texts, (shaped as unknown[]).map(sentText)) ? undefined : texts;
  }
  const text = textOf(value, shaped, attribute, mapping, locales);
  return text === sentText(shaped) ? undefined : text;
};

/**
 * The texts of the fields that `shapeForChannel` makes of the values, for the templates of delivery
 * targets. Only those that the sent values do not tell, and with `only` those of these fields.
 */
export const textsForChannel = (
  values: Record<string, unknown>,
  channel: Shaping,
  attributes: ReadonlyMap<string, ShapedAttribute>,
  locales: readonly string[],
  only?: ReadonlySet<string>
): FieldTexts => {
  const mappings = new Map(channel.attribute_mappings.map(m => [m.attribute_id, m]));
  // A template owns its field
  const templated = new Set(channel.templates.map(({ target_field }) => target_field));
  return Object.fromEntries(
    Object.entries(values).flatMap(([id, value]) => {
      const attribute = attributes.get(id);
      const mapping = mappings.get(id);
      const field = mapping?.target_field ?? id;
      if (attribute === undefined || templated.has(field) || only?.has(field) === false) return [];
      const shaped = transformValue(value, channel, attribute, mapping, locales);
      const text = ownText({ value, shaped, attribute, mapping }, locales);
      return text === undefined ? [] : [[field, text]];
    })
  );
};

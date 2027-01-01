import { VALUE_MAPPED_TYPES } from '@hyllahq/api-types/channelMappings';
import {
  parseFieldTemplate,
  parseTemplate,
  referencesOf,
  TemplateError
} from '@hyllahq/api-types/channelTemplate';
import { isUnitInFamily, type MeasurementFamily } from '@hyllahq/api-types/measurementUnits';
import {
  fieldProblem,
  referenceMessage,
  referenceProblem
} from '@hyllahq/api-types/templateInputs';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type {
  ChannelAttributeMapping,
  ChannelDb,
  ChannelTemplate
} from '../locales/db/localesDatabase';

const invalid = (message: string): never => {
  throw new ORPCError('BAD_REQUEST', { message });
};

const requireLocales = async (db: DatabaseAdapter, workspace: string, codes: string[]) => {
  for (const code of codes) {
    if ((await db.locales.getLocale(workspace, code)) === null) {
      invalid(`Locale ${code} was not found`);
    }
  }
};

/** The unit and value maps must fit the type of the attribute. */
const checkSettings = (attribute: AttributeDb, mapping: ChannelAttributeMapping) => {
  const { unit, decimals, value_map, locale_value_maps } = mapping;
  if (unit !== null) {
    const { family } = attribute.config as { family?: MeasurementFamily };
    if (attribute.type !== 'measurement' || family === undefined) {
      invalid(`Attribute ${attribute.code} is not a measurement, so it takes no unit`);
    } else if (!isUnitInFamily(family, unit)) {
      invalid(`'${unit}' is not a ${family} unit`);
    }
  } else if (decimals !== null) {
    invalid('Decimals can only be set together with a unit');
  }

  const keys = [value_map, ...Object.values(locale_value_maps)].flatMap(map => Object.keys(map));
  if (keys.length === 0) return;
  if (!VALUE_MAPPED_TYPES.includes(attribute.type)) {
    invalid(`The values of attribute ${attribute.code} cannot be mapped`);
  }
  if (attribute.type === 'text') return;
  const { options = [] } = attribute.config as { options?: { code: string }[] };
  const allowed = new Set(
    attribute.type === 'boolean' ? ['true', 'false'] : options.map(option => option.code)
  );
  const unknown = keys.find(key => !allowed.has(key));
  if (unknown !== undefined) invalid(`'${unknown}' is not a value of ${attribute.code}`);
};

/** Each attribute exists in the workspace, is mapped once and gets settings of its type. */
export const requireMappings = async (
  db: DatabaseAdapter,
  workspace: string,
  mappings: ChannelAttributeMapping[]
) => {
  const seen = new Set<string>();
  for (const mapping of mappings) {
    const { attribute_id } = mapping;
    const attribute = await db.attributes.getAttribute(workspace, attribute_id);
    if (attribute === null) invalid(`Attribute ${attribute_id} was not found`);
    if (seen.has(attribute_id)) invalid(`Attribute ${attribute_id} is mapped more than once`);
    seen.add(attribute_id);
    checkSettings(attribute!, mapping);
    await requireLocales(db, workspace, Object.keys(mapping.locale_value_maps));
  }
};

const referencesIn = (field: string, template: string, parse = parseTemplate) => {
  try {
    return referencesOf(parse(template));
  } catch (error) {
    if (error instanceof TemplateError) {
      return invalid(`The template of ${field} is not valid: ${error.message}`);
    }
    throw error;
  }
};

/** Each template parses and inserts attributes that exist and have text. */
export const requireTemplates = async (
  db: DatabaseAdapter,
  workspace: string,
  templates: ChannelTemplate[]
) => {
  if (templates.length === 0) return;
  const attributes = new Map(
    (await db.attributes.listAttributes(workspace, true)).map(a => [a.code, a])
  );
  for (const { target_field, template, locale_templates } of templates) {
    for (const text of [template, ...Object.values(locale_templates)]) {
      for (const { ref, joined } of referencesIn(target_field, text)) {
        const attribute = attributes.get(ref.code);
        if (attribute === undefined) invalid(`Attribute ${ref.code} was not found`);
        const problem = referenceProblem(ref, attribute!, joined);
        if (problem !== null) invalid(referenceMessage(problem, ref));
      }
    }
    await requireLocales(db, workspace, Object.keys(locale_templates));
  }
};

type ChannelField = { type: string; config?: unknown };

/** The fields that the export of a channel can hold, with the type of the value in each. */
export const channelFieldsOf = async (
  db: DatabaseAdapter,
  { workspace_id, attribute_mappings, templates }: ChannelDb
): Promise<ReadonlyMap<string, ChannelField>> => {
  const names = new Map(
    attribute_mappings.map(({ attribute_id, target_field }) => [attribute_id, target_field])
  );
  const attributes = await db.attributes.listAttributes(workspace_id, true);
  return new Map<string, ChannelField>([
    ...attributes.map(attribute => [names.get(attribute.id) ?? attribute.id, attribute] as const),
    // A template owns its field
    ...templates.map(({ target_field }) => [target_field, { type: 'text' }] as const)
  ]);
};

/** Refuses a template for a delivery target that cannot be read, or not from these fields. */
export const checkFieldTemplate = (
  column: string,
  template: string,
  fields: ReadonlyMap<string, ChannelField>
) => {
  for (const { ref, joined } of referencesIn(column, template, parseFieldTemplate)) {
    const field = fields.get(ref.code);
    const problem = field === undefined ? null : fieldProblem(ref, field, joined);
    if (problem !== null) {
      invalid(`The template of ${column} is not valid: ${referenceMessage(problem, ref, 'Field')}`);
    }
  }
};

/** A field name serves one mapping or template. */
export const requireUniqueFields = (
  mappings: ChannelAttributeMapping[],
  templates: ChannelTemplate[]
) => {
  const fields = new Set<string>();
  for (const { target_field } of [...mappings, ...templates]) {
    if (fields.has(target_field)) invalid(`The field name ${target_field} is used more than once`);
    fields.add(target_field);
  }
};

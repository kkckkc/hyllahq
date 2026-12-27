import { NO_MAPPING_SETTINGS, type MappingSettings } from '@hyllahq/api-types/channelMappings';
import type { TemplateLimit } from '@hyllahq/api-types/templateLimit';
import type { ChannelAttributeMapping, ChannelTemplate } from './localesDatabase';

export type MappingRow = {
  channel_code: string;
  attribute_id: string;
  target_field: string;
  /** The settings as JSON, or null when the attribute is only renamed */
  transform: string | null;
};

export type TemplateRow = {
  channel_code: string;
  target_field: string;
  template: string;
  locale_templates: string;
  /** The limit as JSON, or null without one */
  result_limit: string | null;
};

export const toMapping = ({
  attribute_id,
  target_field,
  transform
}: MappingRow): ChannelAttributeMapping => ({
  attribute_id,
  target_field,
  ...NO_MAPPING_SETTINGS,
  ...(transform === null ? {} : (JSON.parse(transform) as MappingSettings))
});

export const toTransform = ({
  unit,
  decimals,
  value_map,
  locale_value_maps,
  passport_access
}: ChannelAttributeMapping) => {
  const renamedOnly =
    unit === null &&
    decimals === null &&
    Object.keys(value_map).length === 0 &&
    Object.keys(locale_value_maps).length === 0 &&
    passport_access === 'public';
  return renamedOnly
    ? null
    : JSON.stringify({ unit, decimals, value_map, locale_value_maps, passport_access });
};

export const toTemplate = ({
  target_field,
  template,
  locale_templates,
  result_limit
}: TemplateRow): ChannelTemplate => ({
  target_field,
  template,
  locale_templates: JSON.parse(locale_templates) as Record<string, string>,
  ...(result_limit !== null && { limit: JSON.parse(result_limit) as TemplateLimit })
});

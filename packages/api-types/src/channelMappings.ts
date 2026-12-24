/** Which transformations of a channel field fit which attribute type. */

import type { PassportAccessLevel } from './passportAccess';

/** The types whose values can be replaced by the channel's own, keyed by option code or text */
export const VALUE_MAPPED_TYPES: readonly string[] = ['select', 'multi_select', 'boolean', 'text'];

/** The types that have no text to put in a template */
export const NON_TEMPLATE_TYPES: readonly string[] = [
  'asset_reference',
  'entity_reference',
  'table'
];

export type MappingSettings = {
  unit: string | null;
  decimals: number | null;
  value_map: Record<string, string>;
  locale_value_maps: Record<string, Record<string, string>>;
  /** Who sees the attribute in the channel's digital product passport */
  passport_access: PassportAccessLevel;
};

export const NO_MAPPING_SETTINGS: MappingSettings = {
  unit: null,
  decimals: null,
  value_map: {},
  locale_value_maps: {},
  passport_access: 'public'
};

/** The overrides for locales that are still there, leaving out empty ones. */
export const overridesFor = <T>(
  overrides: Record<string, T>,
  locales: ReadonlySet<string>
): Record<string, T> =>
  Object.fromEntries(Object.entries(overrides).filter(([locale]) => locales.has(locale)));

/**
 * The mapping without the settings its attribute can no longer take, for example after its type
 * changed, so that it can be saved again.
 */
export const applicableMapping = <M extends MappingSettings>(
  mapping: M,
  type: string,
  locales: ReadonlySet<string>
): M => {
  const measured = type === 'measurement' && mapping.unit !== null;
  const mapped = VALUE_MAPPED_TYPES.includes(type);
  return {
    ...mapping,
    unit: measured ? mapping.unit : null,
    decimals: measured ? mapping.decimals : null,
    value_map: mapped ? mapping.value_map : {},
    locale_value_maps: mapped ? overridesFor(mapping.locale_value_maps, locales) : {}
  };
};

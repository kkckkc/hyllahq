/** Types whose values a rule can look up in a table. */
export const MAP_SOURCE_TYPES: readonly string[] = [
  'text',
  'select',
  'multi_select',
  'boolean',
  'number',
  'date'
];

/**
 * Types a rule can write from a table. References are left out, as records have other ids in another
 * workspace.
 */
export const MAP_TARGET_TYPES: readonly string[] = [
  ...MAP_SOURCE_TYPES,
  'rich_text',
  'measurement',
  'price'
];

/**
 * What a value is looked up by, which is the same for texts that differ only in case and in spaces
 * around them. Empty for a value there is nothing to look up for.
 */
export const pairKey = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value).normalize('NFC').trim().toLowerCase();

/** What of a value is looked up: each option of a multi-select, and else the value itself. */
export const lookedUp = (value: unknown): unknown[] =>
  (Array.isArray(value) ? value : [value]).filter(item => pairKey(item) !== '');

/** The attribute as the left side of a table takes its values: one option of a multi-select. */
export const pairSourceOf = <A extends { type: string; config: unknown }>(attribute: A): A => {
  if (attribute.type !== 'multi_select') return attribute;
  const { options } = attribute.config as { options: unknown };
  return { ...attribute, type: 'select', config: { options } };
};

/** Whether the table can turn values of the one type into the other. */
export const canMap = (from: string, to: string) =>
  MAP_SOURCE_TYPES.includes(from) &&
  MAP_TARGET_TYPES.includes(to) &&
  (from !== 'multi_select' || to === 'multi_select');

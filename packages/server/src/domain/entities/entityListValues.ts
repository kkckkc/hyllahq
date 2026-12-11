import type { AttributeDb } from '../attributes/db/attributesDatabase';

type Resolved = Record<string, unknown> | undefined;

const optionLabel = (attribute: AttributeDb, code: unknown) => {
  const options = (attribute.config['options'] ?? []) as {
    code: string;
    label: string;
  }[];
  return options.find(option => option.code === code)?.label ?? String(code);
};

/**
 * The text a key attribute shows in the list of records, or null when it has no value or its
 * type has no short text form. Takes the value that is not localised or channel specific when
 * there is one, otherwise the first.
 */
export const listDisplayValue = (attribute: AttributeDb, resolved: Resolved): string | null => {
  if (!resolved) return null;
  const value = resolved['|'] ?? Object.values(resolved)[0];
  switch (attribute.type) {
    case 'text':
    case 'rich_text':
    case 'date':
      return typeof value === 'string' && value !== '' ? value : null;
    case 'number':
      return typeof value === 'number' ? String(value) : null;
    case 'boolean':
      return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null;
    case 'select':
      return typeof value === 'string' ? optionLabel(attribute, value) : null;
    case 'multi_select':
      return Array.isArray(value) && value.length > 0
        ? value.map(code => optionLabel(attribute, code)).join(', ')
        : null;
    default:
      return null;
  }
};

/** Whether the attribute applies to every record of the entity type. */
export const appliesToType = (attribute: AttributeDb, entityTypeId: string) =>
  attribute.scope_kind === 'global' ||
  attribute.scope_kind === 'plugin' ||
  (attribute.scope_kind === 'entity_type' && attribute.scope_id === entityTypeId);

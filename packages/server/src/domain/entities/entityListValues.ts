import { scopeKey, scopeOfAddress } from '../values/valueScope';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { AttributeDb } from '../attributes/db/attributesDatabase';

type Resolved = Record<string, unknown> | undefined;

/**
 * The text a key attribute shows in the list of records, or null when it has no value or its
 * type has no short text form. Takes the value that is not localised and shared by every catalog and channel when
 * there is one, otherwise the first.
 */
export const listDisplayValue = (attribute: AttributeDb, resolved: Resolved): string | null => {
  if (!resolved) return null;
  const value = resolved[scopeKey(scopeOfAddress({}))] ?? Object.values(resolved)[0];
  const type = findAttributeType(attribute.type);
  if (type) return type.display(value, attribute.config);
  // The type is no longer installed, so the value is shown as it is stored
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/** Whether the attribute applies to every record of the entity type. */
export const appliesToType = (attribute: AttributeDb, entityTypeId: string) =>
  attribute.scope_kind === 'global' ||
  attribute.scope_kind === 'plugin' ||
  (attribute.scope_kind === 'entity_type' && attribute.scope_id === entityTypeId);

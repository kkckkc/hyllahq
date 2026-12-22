import { parseScopeKey, scopeKey, scopeOfAddress } from '../values/valueScope';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { AttributeDb } from '../attributes/db/attributesDatabase';

type Resolved = Record<string, unknown> | undefined;

/** The locale and channel the list shows values for; either may be left out. */
export type ListScope = { locale?: string | undefined; channel?: string | undefined };

/**
 * The value to show. Without a locale or channel it takes the value that is not localised and
 * shared by every catalog and channel when there is one, otherwise the first. With them it takes
 * the value of that locale and channel, then of the locale, then of the channel, then the shared
 * one, so a localised value of another locale is never shown in its place.
 */
const pickValue = (resolved: Record<string, unknown>, { locale, channel }: ListScope) => {
  const shared = resolved[scopeKey(scopeOfAddress({}))];
  if (!locale && !channel) return shared ?? Object.values(resolved)[0];
  const entries = Object.entries(resolved).map(([key, value]) => ({
    scope: parseScopeKey(key),
    value
  }));
  const find = (matches: (scope: ReturnType<typeof parseScopeKey>) => boolean) =>
    entries.find(entry => matches(entry.scope))?.value;
  return (
    (locale && channel
      ? find(scope => scope.locale === locale && scope.channel === channel)
      : undefined) ??
    (locale ? find(scope => scope.locale === locale && scope.channel === '') : undefined) ??
    (channel ? find(scope => scope.locale === '' && scope.channel === channel) : undefined) ??
    shared
  );
};

/**
 * The text a key attribute shows in the list of records, or null when it has no value or its
 * type has no short text form.
 */
export const listDisplayValue = (
  attribute: AttributeDb,
  resolved: Resolved,
  scope: ListScope = {}
): string | null => {
  if (!resolved) return null;
  const value = pickValue(resolved, scope);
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

import { format } from '../i18n/i18n';
import { roleWithLimit } from '../members/limitText';

export type FieldChange = { field: string; before: unknown; after: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The fields that differ between the old and new value of an event. A created or deleted target
 * lists all of its fields. A value that is not an object is shown as a single `value` field.
 */
export const changedFields = (before: unknown, after: unknown): FieldChange[] => {
  const old = isRecord(before) ? before : before == null ? {} : { value: before };
  const next = isRecord(after) ? after : after == null ? {} : { value: after };
  return [...new Set([...Object.keys(old), ...Object.keys(next)])]
    .filter(field => JSON.stringify(old[field]) !== JSON.stringify(next[field]))
    .map(field => ({ field, before: old[field], after: next[field] }));
};

const isGrants = (
  value: unknown
): value is {
  role: string;
  catalogs?: string[];
  locales?: string[];
  attribute_groups?: string[];
}[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(item => isRecord(item) && typeof item['role'] === 'string');

/** A value on one line, for a table cell. Roles a member holds read as `Editor (sweden; sv-SE)`. */
export const formatValue = (value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value === 'string') {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? format().date(value) : value;
  }
  if (typeof value === 'number') return format().number(value, { maximumFractionDigits: 20 });
  if (isGrants(value)) return value.map(grant => roleWithLimit(grant.role, grant)).join(', ');
  const json = JSON.stringify(value);
  return json.length > 120 ? `${json.slice(0, 117)}...` : json;
};

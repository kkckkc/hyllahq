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

/** A value on one line, for a table cell. */
export const formatValue = (value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  const json = JSON.stringify(value);
  return json.length > 120 ? `${json.slice(0, 117)}...` : json;
};

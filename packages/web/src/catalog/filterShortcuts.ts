import type { EntityStatus } from '@hyllahq/api-types/recordBasics';
import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';

type ShortcutField = 'text' | 'status' | 'channel';

const soleOf = <F extends ShortcutField>({ match, conditions }: RecordFilter, field: F) => {
  const found = conditions.filter(
    (one): one is Extract<Condition, { field: F }> => one.field === field
  );
  return { sole: found[0], clear: match === 'all' && found.length <= 1 };
};

/** The one status all records of the filter have; undefined when it does not say so. */
export const statusOf = (filter: RecordFilter): EntityStatus | undefined => {
  const { sole, clear } = soleOf(filter, 'status');
  return clear && sole?.op === 'any_of' && sole.values.length === 1 ? sole.values[0] : undefined;
};

/**
 * What the search box, status tabs and channel picker of the list show for conditions; null for
 * one that cannot show them. An unset one is empty.
 */
export const shortcutsOf = (filter: RecordFilter) => {
  const text = soleOf(filter, 'text');
  const status = soleOf(filter, 'status');
  const channel = soleOf(filter, 'channel');
  const single = statusOf(filter);
  return {
    text: text.clear ? { value: text.sole?.text } : null,
    status:
      status.clear && (status.sole === undefined || single !== undefined)
        ? { value: single }
        : null,
    channel: channel.clear ? { value: channel.sole?.channel } : null
  };
};

/** The filter with what one of those controls was set to, in the place of its condition. */
export const withShortcut = (
  { match, conditions }: RecordFilter,
  field: ShortcutField,
  next: Condition | undefined
): RecordFilter => {
  const index = conditions.findIndex(one => one.field === field);
  if (index < 0) return { match, conditions: next ? [...conditions, next] : conditions };
  return { match, conditions: conditions.toSpliced(index, 1, ...(next ? [next] : [])) };
};

import { entitySearchFilterSchema } from '@hyllahq/api-types/entitiesContract';
import { type RecordFilter, recordFilterSchema } from '@hyllahq/api-types/recordFilter';
import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';

export type ListedFilter = { entityTypeId: string; record_filter: RecordFilter };

export const lastListFilterKey = (workspace: string) => `hyllahq.catalog.lastFilter.${workspace}`;

/** Remembers what the record list is narrowed to, for this browser tab. */
export const rememberListFilter = (workspace: string, listed: ListedFilter) => {
  try {
    sessionStorage.setItem(lastListFilterKey(workspace), JSON.stringify(listed));
  } catch {
    // Storage is full or off limits: there is then just nothing to copy the filters from
  }
};

/** What the record list last visited in this tab was narrowed to; null when none was. */
export const readListFilter = (workspace: string): ListedFilter | null => {
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(lastListFilterKey(workspace)) ?? 'null'
    );
    if (typeof stored !== 'object' || stored === null) return null;
    const { entityTypeId, record_filter, filter } = stored as Record<string, unknown>;
    if (typeof entityTypeId !== 'string') return null;
    const kept = recordFilterSchema.safeParse(record_filter);
    if (kept.success) return { entityTypeId, record_filter: kept.data };
    // A tab from before the list had conditions holds the old form
    const old = entitySearchFilterSchema.safeParse(filter);
    return old.success
      ? { entityTypeId, record_filter: fromFlatFilter(old.data).record_filter }
      : null;
  } catch {
    return null;
  }
};

import {
  type EntitySearchFilterInput,
  entitySearchFilterSchema
} from '@hyllahq/api-types/entitiesContract';

export type ListedFilter = { entityTypeId: string; filter: EntitySearchFilterInput };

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
    const { entityTypeId, filter } = stored as Partial<Record<keyof ListedFilter, unknown>>;
    const parsed = entitySearchFilterSchema.safeParse(filter);
    return typeof entityTypeId === 'string' && parsed.success
      ? { entityTypeId, filter: parsed.data }
      : null;
  } catch {
    return null;
  }
};

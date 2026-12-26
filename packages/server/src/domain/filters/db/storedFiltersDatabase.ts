/** Where filters are kept as JSON: the table and column, and whether every value there is a filter. */
export const storedFilterColumns = {
  view: { table: 'saved_view', column: 'query', always: true },
  category: { table: 'category', column: 'rule', always: true },
  release: { table: 'channel_release', column: 'selection', always: false },
  resolved_release: { table: 'channel_release', column: 'resolved_criteria', always: false },
  recurring: { table: 'recurring_definition', column: 'selection', always: false },
  publication: { table: 'workspace_publication', column: 'selections', always: false },
  rule: { table: 'derivation_rule', column: 'definition', always: true }
} as const;

export type StoredFilterKind = keyof typeof storedFilterColumns;

/** In JSON text a quote within a value is escaped, so only keys look like these. */
export const NEW_FORM = '%"record_filter":%';
export const OLD_FORM = '%"filter":%';

export type StoredFilterDb = { workspace_id: string; id: string; value: string };

/** What is left of the filters stored before there were conditions. */
export type StoredFiltersDatabase = {
  /** The values that hold a filter in the old form, as JSON. */
  listOld(kind: StoredFilterKind): Promise<StoredFilterDb[]>;
  /** Writes the value unless it was changed meanwhile; returns whether it was written. */
  replace(kind: StoredFilterKind, row: StoredFilterDb, value: string): Promise<boolean>;
};

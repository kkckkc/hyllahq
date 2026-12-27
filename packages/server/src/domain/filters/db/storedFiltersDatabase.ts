/** In JSON text a quote within a value is escaped, so only keys look like these. */
const NEW_FORM = '%"record_filter":%';
export const OLD_FORM = '%"filter":%';

/**
 * Where filters are kept as JSON: the table and column, whether every value there is a filter, and
 * what tells the new form. That of a rule also has its actions, which came later.
 */
export const storedFilterColumns = {
  view: { table: 'saved_view', column: 'query', always: true, newForm: NEW_FORM },
  category: { table: 'category', column: 'rule', always: true, newForm: NEW_FORM },
  release: { table: 'channel_release', column: 'selection', always: false, newForm: NEW_FORM },
  resolved_release: {
    table: 'channel_release',
    column: 'resolved_criteria',
    always: false,
    newForm: NEW_FORM
  },
  recurring: {
    table: 'recurring_definition',
    column: 'selection',
    always: false,
    newForm: NEW_FORM
  },
  publication: {
    table: 'workspace_publication',
    column: 'selections',
    always: false,
    newForm: NEW_FORM
  },
  rule: { table: 'derivation_rule', column: 'definition', always: true, newForm: '%"actions":%' }
} as const;

export type StoredFilterKind = keyof typeof storedFilterColumns;

export type StoredFilterDb = { workspace_id: string; id: string; value: string };

/** What is left of the filters stored before there were conditions. */
export type StoredFiltersDatabase = {
  /** The values that hold a filter in the old form, as JSON. */
  listOld(kind: StoredFilterKind): Promise<StoredFilterDb[]>;
  /** Writes the value unless it was changed meanwhile; returns whether it was written. */
  replace(kind: StoredFilterKind, row: StoredFilterDb, value: string): Promise<boolean>;
};

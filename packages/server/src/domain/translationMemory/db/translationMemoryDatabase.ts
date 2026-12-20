/** The latest translation of one value: a record, attribute, locale, catalog and channel. */
export type MemoryEntryDb = {
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  source_locale: string;
  source_text: string;
  /** The source as texts are compared, see `normalizeText` */
  source_normalized: string;
  source_length: number;
  target_text: string;
  origin: string;
  updated_at: Date;
};

export type MemoryQuery = {
  workspaceId: string;
  sourceLocale: string;
  locale: string;
  /** Normalized */
  text: string;
  minLength: number;
  maxLength: number;
  limit: number;
};

/** A translated value as stored among the value candidates. */
export type TranslatedValueKey = {
  entity_id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  source: string;
};

export type TranslationMemoryDatabase = {
  /** Adds the entry, or replaces the one of the same value. */
  remember(entry: MemoryEntryDb): Promise<void>;
  /** Adds the entry unless the value has one. */
  rememberIfNew(entry: MemoryEntryDb): Promise<void>;
  /** Entries whose source is the text or shares much with it, the likeliest first. */
  candidates(query: MemoryQuery): Promise<MemoryEntryDb[]>;
  /** Removes what was translated into or from the locale. */
  deleteLocale(workspaceId: string, locale: string): Promise<void>;
  /** The workspaces whose earlier translations are still to be added. */
  pendingBackfills(): Promise<string[]>;
  completeBackfill(workspaceId: string): Promise<void>;
  /** The active translated values of a workspace in key order, from after `after`. */
  listTranslatedValues(
    workspaceId: string,
    after: TranslatedValueKey | null,
    limit: number
  ): Promise<TranslatedValueKey[]>;
};

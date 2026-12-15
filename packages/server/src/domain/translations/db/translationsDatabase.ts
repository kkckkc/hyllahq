/**
 * Where a value to translate stands in its target locale: `missing` has no value there yet,
 * `outdated` has one whose source changed since, and `done` has an up-to-date one.
 */
export type TranslationWorkStatus = 'missing' | 'outdated' | 'done';

/** One value to translate: an attribute of a record at a channel, into the target locale. */
export type TranslationWorkRow = {
  entity_id: string;
  entity_type_id: string;
  attribute_id: string;
  /** `''` when not channel specific */
  channel: string;
  status: TranslationWorkStatus;
  /** The pending change request that proposes a translation for it; null when there is none */
  change_request_id: string | null;
};

/**
 * Which values a translation into `locale` from `sourceLocale` covers: localizable text and rich
 * text values of records that are not archived, with a value of their own in the source locale or
 * an outdated translation in the target.
 */
export type TranslationScope = {
  locale: string;
  sourceLocale: string;
  entityTypeId?: string;
  /** Only records in these catalogs, and their variants. */
  inCatalogs?: readonly string[];
  /** Only these attributes. */
  attributeIds?: readonly string[];
};

export type TranslationQueueFilter = TranslationScope & {
  statuses: readonly Exclude<TranslationWorkStatus, 'done'>[];
  /** True for only the values a pending change request proposes, false for only the others. */
  inReview: boolean;
  /** Continues after this value, in the order of the list. */
  after?: Pick<TranslationWorkRow, 'entity_id' | 'attribute_id' | 'channel'>;
  limit: number;
};

export type TranslationCounts = {
  /** Every value the scope covers */
  total: number;
  /** Not translated and not in review */
  missing: number;
  /** Translated before the source changed and not in review */
  outdated: number;
  /** Missing or outdated, with a translation waiting for approval */
  in_review: number;
};

export type TranslationsDatabase = {
  /** The values still to translate, by record, attribute and channel. */
  listQueue(workspaceId: string, filter: TranslationQueueFilter): Promise<TranslationWorkRow[]>;
  counts(workspaceId: string, scope: TranslationScope): Promise<TranslationCounts>;
  /**
   * What a source value was at a change sequence: the latest change at or before it to the
   * attribute at the locale, on the record or an ancestor, at the channel or for every channel.
   * Null when nothing had changed by then.
   */
  sourceAt(
    workspaceId: string,
    chain: readonly string[],
    attributeId: string,
    locale: string,
    channel: string,
    sequence: number
  ): Promise<{ value: unknown } | null>;
};

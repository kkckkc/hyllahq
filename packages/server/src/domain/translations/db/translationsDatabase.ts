import type { ValueScope } from '../../values/valueScope';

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
  /** `''` when not catalog specific */
  catalog: string;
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
  /**
   * Only records in these catalogs and their variants, and of those only the values set for one of
   * these catalogs or their channels: shared values are not for someone limited to catalogs.
   */
  inCatalogs?: readonly string[];
  /** Only these attributes. */
  attributeIds?: readonly string[];
};

/**
 * Where a value still to translate is in the work: `open` to translate, `at_service` sent to a
 * translation service that has not returned it, `in_review` proposed by a pending change request.
 */
export type TranslationStage = 'open' | 'at_service' | 'in_review';

export type TranslationQueueFilter = TranslationScope & {
  statuses: readonly Exclude<TranslationWorkStatus, 'done'>[];
  stage: TranslationStage;
  /** Continues after this value, in the order of the list. */
  after?: Pick<TranslationWorkRow, 'entity_id' | 'attribute_id' | 'catalog' | 'channel'>;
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
  /** Missing or outdated, sent to a translation service that has not returned it */
  at_service: number;
};

export type TranslationJobStatus = 'sending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';

/** A job sent to a translation service, translating values of one locale from its fallback. */
export type TranslationJobDb = {
  id: string;
  workspace_id: string;
  /** The full code of the service, `<plugin>.<code>` */
  service: string;
  name: string;
  locale: string;
  source_locale: string;
  status: TranslationJobStatus;
  /** The id the service knows the job by; null until it is sent */
  external_id: string | null;
  /** What the service said last, such as why it failed */
  message: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
};

/**
 * Where a value of a job stands: `sent` and not returned yet, `applied` to the record, `submitted`
 * for review as a change request, `failed` when it could not be written or the job failed, or
 * `cancelled` with the job before it was returned.
 */
export type TranslationJobItemStatus = 'sent' | 'applied' | 'submitted' | 'failed' | 'cancelled';

export type TranslationJobItemDb = {
  job_id: string;
  key: string;
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  locale: string;
  /** `''` when not catalog specific */
  catalog: string;
  /** `''` when not channel specific */
  channel: string;
  /** The source value as it was sent */
  source_value: unknown;
  /** The change sequence of the source when it was sent */
  source_sequence: number;
  status: TranslationJobItemStatus;
  /** The translation returned; null until then */
  value: unknown;
  /** What the service told about the translation, kept as its provenance */
  details: Record<string, unknown> | null;
  change_request_id: string | null;
  error: string | null;
  returned_at: Date | null;
};

export type TranslationJobItemCount = {
  job_id: string;
  status: TranslationJobItemStatus;
  count: number;
};

export type TranslationJobQuery = {
  locale?: string;
  /** Only jobs created before this one, newest first */
  before?: { created_at: Date; id: string };
  limit: number;
};

export type TranslationsDatabase = {
  /** The values still to translate, by record, attribute, catalog and channel. */
  listQueue(workspaceId: string, filter: TranslationQueueFilter): Promise<TranslationWorkRow[]>;
  counts(workspaceId: string, scope: TranslationScope): Promise<TranslationCounts>;
  /**
   * What a source value was at a change sequence: the latest change at or before it to the
   * attribute at the locale, on the record or an ancestor, at the scope or a wider one. `catalog`
   * of the scope is the one the channel belongs to, when it names a channel.
   * Null when nothing had changed by then.
   */
  sourceAt(
    workspaceId: string,
    chain: readonly string[],
    attributeId: string,
    scope: ValueScope,
    sequence: number
  ): Promise<{ value: unknown } | null>;

  insertJob(job: TranslationJobDb, items: readonly TranslationJobItemDb[]): Promise<void>;
  getJob(workspaceId: string, id: string): Promise<TranslationJobDb | null>;
  /** Newest first. */
  listJobs(workspaceId: string, query: TranslationJobQuery): Promise<TranslationJobDb[]>;
  /** The jobs of every workspace that a service is working on, oldest first. */
  listJobsInProgress(): Promise<TranslationJobDb[]>;
  /** Saves the job if its status still matches what the caller read. */
  updateJob(job: TranslationJobDb, previousStatus: TranslationJobStatus): Promise<boolean>;
  /** The items of a job in key order, optionally only those of a status. */
  listItems(
    jobId: string,
    filter?: { status?: TranslationJobItemStatus; limit?: number }
  ): Promise<TranslationJobItemDb[]>;
  getItems(jobId: string, keys: readonly string[]): Promise<TranslationJobItemDb[]>;
  updateItem(item: TranslationJobItemDb): Promise<void>;
  /** Moves every item of a job still at the service to another status. Returns how many. */
  closeSentItems(
    jobId: string,
    status: Extract<TranslationJobItemStatus, 'failed' | 'cancelled'>,
    error: string | null
  ): Promise<number>;
  /** How many values of the records are at a service. */
  countSentItems(workspaceId: string, entityIds: readonly string[]): Promise<number>;
  /** Cancels the values of the records still at a service. */
  cancelSentItems(workspaceId: string, entityIds: readonly string[]): Promise<void>;
  countItems(jobIds: readonly string[]): Promise<TranslationJobItemCount[]>;
  /** The items whose translation a change request proposes. */
  listItemsOfRequest(workspaceId: string, requestId: string): Promise<TranslationJobItemDb[]>;
  /**
   * The latest translation returned for a value, applied or submitted for review, with its job;
   * null when no service returned one.
   */
  latestReturned(
    workspaceId: string,
    address: { entity_id: string; attribute_id: string } & ValueScope
  ): Promise<{ job: TranslationJobDb; item: TranslationJobItemDb } | null>;
};

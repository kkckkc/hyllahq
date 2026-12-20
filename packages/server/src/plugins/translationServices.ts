/** One value to translate, as a translation service is sent it. */
export type TranslationSegment = {
  /** Identifies the segment within its job; the service returns it with the translation */
  key: string;
  entity_id: string;
  /** The code of the attribute */
  attribute: string;
  /** `*` when the value is not catalog specific */
  catalog: string;
  /** `*` when the value is not channel specific */
  channel: string;
  type: 'text' | 'rich_text';
  /** The most characters the translation may have; null when there is no limit */
  max_length: number | null;
  /** The value in the source locale */
  source: unknown;
  /** What helps a translator: the record it belongs to and the attribute's label */
  context: { title: string; attribute_label: string };
  /** Glossary terms found in the source; a null translation means the term is not translated */
  glossary?: { term: string; translation: string | null }[];
  /**
   * Earlier translations of similar sources that the sender of the job can read, best first. The
   * score is how alike the sources are in percent, 100 only when identical
   */
  memory?: { source: string; target: string; score: number }[];
};

export type TranslationJobRequest = {
  /** The id of the job in HyllaHQ. A job can be sent again after a failure: use it to send once */
  id: string;
  name: string;
  source_locale: string;
  target_locale: string;
  segments: TranslationSegment[];
};

export type ReturnedTranslation = {
  key: string;
  /** A value of the attribute's type */
  value: unknown;
  /** Kept with the value as its provenance, such as the translator, the engine or a TM match */
  details?: Record<string, unknown>;
};

export type TranslationJobState = {
  status: 'in_progress' | 'completed' | 'failed' | 'cancelled';
  /** Shown with the job, for instance why it failed */
  message?: string;
  /** What is translated so far; a translation returned before is ignored */
  translations: ReturnedTranslation[];
};

export type TranslationServiceContext<Config = unknown> = {
  config: Config;
  workspaceId: string;
  /** Aborted when the run must stop; pass it to requests */
  signal: AbortSignal;
};

/**
 * Sends values to a translation management system and brings the translations back. A job is
 * submitted once and then polled until it is done; both run as background jobs, outside
 * transactions. Returned values are written as source `translation:<plugin>.<code>`. The members
 * are methods so that services of different configs fit in one list.
 */
export type PluginTranslationService<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  /** Creates the job in the other system; returns the id it is known by there */
  submit(
    job: TranslationJobRequest,
    context: TranslationServiceContext<Config>
  ): Promise<{ external_id: string }>;
  poll(
    external_id: string,
    context: TranslationServiceContext<Config>
  ): Promise<TranslationJobState>;
  /** Stops the job in the other system; without it a cancelled job is only no longer polled */
  cancel?(external_id: string, context: TranslationServiceContext<Config>): Promise<void>;
};

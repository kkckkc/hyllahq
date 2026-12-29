import type { ValueScope } from '../valueScope';

export type CandidateState = 'active' | 'proposed' | 'rejected';

/**
 * Where a candidate lives. `''` means not localised, or not specific to a catalog or channel. A
 * value is shared, for one catalog or for one channel: `catalog` and `channel` are never both set.
 */
export type CandidateKey = {
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  source: string;
};

export type ValueCandidateDb = CandidateKey & {
  state: CandidateState;
  /** Shaped by the attribute type */
  value: unknown;
  /** The number to filter on, see `parseAttributeValue` */
  number: number | null;
  /** The user who wrote the value; null for system writes. */
  actor: string | null;
  /** The API token the value was written through; null for session and system writes. */
  token: string | null;
  /** The job run that wrote the value, for example an import. */
  job: string | null;
  /** Where in the upstream input the value was read, for example a file row and column. */
  raw_ref: string | null;
  /** The locale this value was translated from; null when it is not a translation. */
  source_locale: string | null;
  /** The sequence of the latest change to the source when this value was written or confirmed. */
  source_sequence: number | null;
  updated_at: Date;
  /** The user who confirmed the value as an override; null when nobody has. */
  reviewed_by: string | null;
  reviewed_at: Date | null;
  /** The value it replaced when it was confirmed; null when it replaced none. */
  reviewed_over: unknown;
};

export type ChangeSetDb = {
  id: string;
  workspace_id: string;
  sequence: number;
  actor: string | null;
  token: string | null;
  job: string | null;
  source: string;
  message: string | null;
  created_at: Date;
};

export type ValueChangeDb = Omit<CandidateKey, 'workspace_id'> & {
  change_set_id: string;
  ordinal: number;
  old_state: CandidateState | null;
  new_state: CandidateState | null;
  old_value: unknown;
  new_value: unknown;
};

/** One row of the search index: a winning value an entity holds itself. */
export type SearchValueDb = {
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  /** What filters and facets match exactly; null for long texts, numbers and measurements. */
  value_key: string | null;
  /** What free text search reads; null for values that are not a text. */
  text: string | null;
  number: number | null;
};

/** Resolved values by attribute id, then `locale|catalog|channel` (see `scopeKey`). */
export type ResolvedValues = Record<string, Record<string, unknown>>;

export type ValuesDatabase = {
  /** All candidates of the given entities, in no particular order. */
  listCandidates(workspaceId: string, entityIds: string[]): Promise<ValueCandidateDb[]>;
  /** Whether any entity holds a candidate for the attribute, in any state. */
  attributeHasValues(workspaceId: string, attributeId: string): Promise<boolean>;
  /** The entities holding a candidate for the attribute, in any state. */
  listAttributeEntityIds(workspaceId: string, attributeId: string): Promise<string[]>;
  /** The entities holding a candidate of the source */
  listEntityIdsBySource(workspaceId: string, source: string): Promise<string[]>;
  /** How many active candidates each of the sources has; one without any is left out. */
  countBySource(workspaceId: string, sources: readonly string[]): Promise<Map<string, number>>;
  /**
   * The entities holding an active candidate with exactly this value at the attribute and scope,
   * whatever the source. Used to keep values unique.
   */
  listEntityIdsWithValue(
    workspaceId: string,
    attributeId: string,
    scope: ValueScope,
    value: unknown
  ): Promise<string[]>;
  getCandidate(key: CandidateKey): Promise<ValueCandidateDb | null>;
  /** Throws a `foreign` DatabaseError for an unknown entity or attribute. */
  upsertCandidate(candidate: ValueCandidateDb): Promise<void>;
  deleteCandidate(key: CandidateKey): Promise<boolean>;

  /** Allocates the next sequence from the workspace's counter row, locking it until commit. */
  nextSequence(workspaceId: string): Promise<number>;
  /** The latest sequence given out; 0 before the first change. */
  currentSequence(workspaceId: string): Promise<number>;
  createChangeSet(changeSet: ChangeSetDb): Promise<void>;
  insertValueChanges(changes: ValueChangeDb[]): Promise<void>;
  /** Changes with `after < sequence <= upTo`, in sequence order. */
  listChanges(
    workspaceId: string,
    after: number,
    upTo: number
  ): Promise<(ValueChangeDb & { sequence: number })[]>;
  /** The latest revision at this exact candidate address, including removals. */
  latestCandidateChangeSequence(key: CandidateKey): Promise<number | null>;
  /**
   * The newest change sequence among changes to the attribute at the locale on the entities, in
   * the scope or a wider one; 0 when there is none. For a channel, `catalog` is the catalog it
   * belongs to. Used to tell when a source has moved on.
   */
  latestChangeSequence(
    workspaceId: string,
    entityIds: string[],
    attributeId: string,
    scope: ValueScope
  ): Promise<number>;
  listChangeSets(workspaceId: string): Promise<ChangeSetDb[]>;

  getResolved(workspaceId: string, entityId: string): Promise<ResolvedValues | null>;
  setResolved(workspaceId: string, entityId: string, resolved: ResolvedValues): Promise<void>;
  deleteAllResolved(workspaceId: string): Promise<void>;
  /**
   * Stores which of an entity's own translations are outdated: the source changed, on the entity
   * or an ancestor, after the translation was written or confirmed. `chain` is the entity followed
   * by its ancestors.
   */
  refreshOutdatedTranslations(workspaceId: string, chain: readonly string[]): Promise<void>;
  /** Replaces the search index rows of an entity. `rootId` is the root of its variant tree. */
  replaceSearchValues(
    workspaceId: string,
    entityId: string,
    rootId: string,
    values: readonly SearchValueDb[]
  ): Promise<void>;
  /** The entities that hold rich text whose search index rows have no text yet. */
  listUnindexedRichText(): Promise<{ workspace_id: string; entity_id: string }[]>;
};

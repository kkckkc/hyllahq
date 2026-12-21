import type { CatalogLocaleScope } from '@hyllahq/api-types/permissions';
import type { CriterionKind } from '@hyllahq/api-types/quality';
import type { Misspelling } from '../../../spellcheck/spellChecker';

export type QualityCriterionDb = {
  id: string;
  workspace_id: string;
  entity_type_id: string;
  kind: CriterionKind;
  /** '' for every channel */
  channel: string;
  weight: number;
  config: Record<string, unknown>;
  created_at: Date;
};

export type CriterionStatus = 'evaluated' | 'not_applicable' | 'unsupported' | 'unavailable';

export type CriterionResultDb = {
  criterion_id: string;
  kind: CriterionKind;
  weight: number;
  status: CriterionStatus;
  fraction: number | null;
  /** The attributes that did not pass */
  attribute_ids: string[];
  /** Texts the spell checker refused, which are left out of the fraction */
  skipped?: SkippedTextDb[];
};

export type SkippedTextDb = { attribute_id: string; reason: 'too_long' };

export type SpellingDb = { attribute_id: string; words: Misspelling[] };

export type QualityScoreRow = {
  channel: string;
  locale: string;
  score: number | null;
  criteria: CriterionResultDb[];
  spelling: SpellingDb[];
};

export type QualityFilter = {
  entity_type_id?: string;
  /**
   * Only the scores some entry covers: the entity is in one of its catalogs (a variant in those of
   * its root) and the score is at one of its locales or at none. A limit left out of an entry is
   * none; with no entry, nothing is covered.
   */
  reach?: readonly CatalogLocaleScope[];
};

export type QualityOverviewRow = {
  channel: string;
  locale: string;
  entities: number;
  below: number;
  total: number;
};

export type LowestQualityRow = { entity_id: string; entity_type_id: string; score: number };

/** Which entities of a workspace: the listed ones, those of a type, or with neither, all. */
export type EntitySelector = { entityIds?: readonly string[]; entityTypeId?: string };

export type StaleEntity = {
  workspace_id: string;
  entity_id: string;
  token: string;
  /** Which claim took the mark, so that one whose lease ran out can tell it was overtaken */
  claim: string;
  attempts: number;
};

export type IgnoredWordDb = {
  id: string;
  workspace_id: string;
  /** '' for every locale */
  locale: string;
  word: string;
  created_at: Date;
};

export type SpellKey = { workspaceId: string; checker: string; locale: string; textHash: string };

export type QualityDatabase = {
  listCriteria(workspaceId: string, entityTypeId?: string): Promise<QualityCriterionDb[]>;
  getCriterion(workspaceId: string, id: string): Promise<QualityCriterionDb | null>;
  createCriterion(criterion: QualityCriterionDb): Promise<void>;
  updateCriterion(criterion: QualityCriterionDb): Promise<void>;
  deleteCriterion(workspaceId: string, id: string): Promise<void>;

  /** Replaces every row of the entity. Run in a transaction. */
  replaceScores(workspaceId: string, entityId: string, rows: QualityScoreRow[]): Promise<void>;
  listScores(workspaceId: string, entityId: string): Promise<QualityScoreRow[]>;
  /** Removes the scores and pending marks of the entities of a type. */
  deleteScoresOfType(workspaceId: string, entityTypeId: string): Promise<void>;
  /** Totals per channel and locale over the non-archived entities with a score. */
  overview(workspaceId: string, filter: QualityFilter): Promise<QualityOverviewRow[]>;
  lowest(
    workspaceId: string,
    filter: QualityFilter & { channel: string; locale: string; limit: number }
  ): Promise<LowestQualityRow[]>;

  /**
   * Queues entities to be scored again. Those whose type has no criteria are left out, so that
   * marking costs nothing where quality is not used.
   */
  markStale(workspaceId: string, selector: EntitySelector, token: string, now: Date): Promise<void>;
  isStale(workspaceId: string, entityId: string): Promise<boolean>;
  /**
   * Takes up to `limit` due entities under `claim`; they are not due again until the lease ends.
   */
  claimStale(now: Date, leaseUntil: Date, limit: number, claim: string): Promise<StaleEntity[]>;
  /**
   * Whether the mark is still the one this claim took: not cleared, marked again or claimed by
   * another since. Locks the mark until the transaction ends. Run in a transaction.
   */
  holdsStale(stale: StaleEntity): Promise<boolean>;
  /** Removes the mark, unless it has been marked again or claimed by another since. */
  clearStale(stale: StaleEntity): Promise<void>;
  /** Makes the mark due again at `at`, unless it has been marked again or claimed by another. */
  retryStale(stale: StaleEntity, at: Date): Promise<void>;

  getSpellResult(key: SpellKey): Promise<Misspelling[] | null>;
  saveSpellResult(key: SpellKey, issues: Misspelling[], now: Date): Promise<void>;
  deleteSpellResultsBefore(before: Date): Promise<number>;

  /** The spell checker chosen for the workspace; null when it uses the server's. */
  getSpellChecker(workspaceId: string): Promise<string | null>;
  saveSpellChecker(workspaceId: string, code: string | null): Promise<void>;

  listIgnoredWords(workspaceId: string): Promise<IgnoredWordDb[]>;
  /** Fails as not unique when the locale already ignores the word, in any case. */
  addIgnoredWord(word: IgnoredWordDb): Promise<void>;
  deleteIgnoredWord(workspaceId: string, id: string): Promise<boolean>;
};

import type { RollbackOperation } from '@hyllahq/api-types/releasesContract';
import type { ExportedEntity } from '../../variants/flattenExport';
import type {
  Publication,
  PublicationIssue,
  PublicationTarget,
  ReleasePolicy
} from '@hyllahq/api-types/releasesContract';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import type { ReleaseGroup } from '@hyllahq/api-types/workspaceReleasesContract';
import type { JobRunStatus } from '../../jobs/db/jobsDatabase';

/** What the channel releases of a release share. */
export type ReleaseDb = {
  id: string;
  workspace_id: string;
  /** Counts within the workspace, from 1. */
  number: number;
  name: string;
  created_by: string;
  token_id: string | null;
  created_at: Date;
  selection: ReleaseSelection;
  /** Changes with every change of the release or its parts. */
  revision: number;
};

/** Which releases of a workspace to list or count. */
export type ReleaseListFilter = {
  channel?: string | undefined;
  target?: string | undefined;
  /** Part of the name, or the number with or without its `r`. */
  q?: string | undefined;
  since?: Date | undefined;
};
export type ReleaseGroupCounts = Record<'all' | ReleaseGroup, number>;

/** Which changes of a release to list or count. */
export type ReleaseChangeFilter = {
  kind?: RecordChange['kind'] | undefined;
  /** Text in a value or an external identifier of the product. */
  q?: string | undefined;
};

/** What is frozen of a release for one channel and locale. */
export type NewChannelRelease = {
  id: string;
  channel_code: string;
  locale: string;
  job_run_id?: string;
  rollback_source_id?: string;
};

/** A channel release with what it was asked for. */
export type ReleaseRequest = {
  id: string;
  release_id: string;
  workspace_id: string;
  channel_code: string;
  locale: string;
  name: string;
  created_by: string;
  token_id: string | null;
  created_at: Date;
  job_run_id: string | null;
  selection: ReleaseSelection;
};

/** The search criteria of a release as they were when its products were resolved. */
export type ResolvedCriteria = {
  record_filter: RecordFilter;
  view_name: string | null;
  matched: number;
  ineligible: number;
  not_ready: number;
};

export type PlannedTarget = PublicationTarget & {
  version: string | null;
  entity_ids: string[];
  rejections: DeliveryRejection[];
  /**
   * The last full delivery or release the target had been sent when this was planned; left out of
   * rollbacks and of plans from before it was kept.
   */
  held_run?: string | null;
  /** The runs that failed before it was sent again; what they sent was the same. */
  tried_runs?: string[];
  rollback?: {
    /** Of the rollback state of the target; null for a feed, for which `held_run` tells. */
    generation: string | null;
    operations: PlannedOperation[];
    /** The fields that stay as the target holds them; left out of plans from before that. */
    keeps?: string[];
  };
};
/** With what a feed needs of a restored record besides its values. */
export type PlannedOperation = RollbackOperation & {
  extras?: Omit<ExportedEntity, 'entity_id' | 'level' | 'values'>;
};
/** What a target gets of a record that it did not hold like that before. */
export type RecordChange = {
  target_id: string;
  product_id: string;
  entity_id: string;
  kind: 'added' | 'changed' | 'removed';
  fields: { field: string; before: unknown; after: unknown }[];
};
export type StoredChange = RecordChange & { release_id: string };

export type PublicationData = Omit<
  Publication,
  'revision' | 'targets' | 'published_at' | 'counts'
> & {
  targets: PlannedTarget[];
  issues: PublicationIssue[];
  fingerprint: string | null;
  product_ids: string[];
  /** The other products of the channel, for targets that hold nothing yet. */
  fill_ids?: string[];
  rollback?: { reason: string };
  /** Set when what it changes on its targets was stored. */
  compared?: true;
};
/** The change of one channel release. */
export type PublicationUpdate = {
  data: PublicationData;
  capture?: ReleaseCapture;
  /** Drops what was captured, so that the release is frozen again when it is next confirmed. */
  reset?: boolean;
  /** Set when the products were resolved from criteria; what is stored is kept otherwise. */
  criteria?: ResolvedCriteria;
  /** What it changes on its targets, in place of what was stored; that is kept when left out. */
  changes?: readonly RecordChange[];
};

export type ReleaseCapture = {
  captured_at: Date;
  selected_products: number;
  excluded_products: number;
  records: number;
  snapshot: string | null;
  roots?: Record<string, string>;
  /** The records it holds. */
  versions?: RecordSequence[];
  criteria?: ResolvedCriteria;
};

/** The version history position the content of a record is from; null when it is not known. */
export type RecordSequence = { entity_id: string; sequence: number | null };

/** A record in a published release. */
export type ReleasedRecord = RecordSequence & {
  release_id: string;
  name: string;
  channel_code: string;
  locale: string;
  published_at: Date;
  rollback_source_id: string | null;
};

export type ReleaseSummary = Pick<
  ReleaseRequest,
  'id' | 'release_id' | 'channel_code' | 'locale' | 'name' | 'created_by' | 'created_at'
> & {
  release_number: number;
  /** How many channel releases the release has, with this one. */
  release_parts: number;
  captured_at: Date | null;
  selected_products: number | null;
  excluded_products: number | null;
  records: number | null;
  job_status: JobRunStatus | null;
  job_error: string | null;
  publication: string | null;
  /** The revision of the release it belongs to. */
  publication_revision: number;
  published_at: Date | null;
  rollback_source_id: string | null;
  /** The release that the source of a rollback belongs to; null when it is gone. */
  rollback_release_id: string | null;
  rollback_release_number: number | null;
};

export type ReleaseFilter = {
  locale?: string;
  ready?: boolean;
  offset: number;
  limit: number;
};

export type RollbackTargetState = {
  destination: string;
  generation: string;
  epoch: string;
  empty: boolean;
  uncertain_run: string | null;
  /** Rows from before releases knew their record versions have no `release_id`. */
  rows: Record<string, { run_id: string; release_id?: string | null; row: ExportedEntity | null }>;
};

export type ReleaseReceipt = {
  run_id: string;
  target_id: string;
  release_id: string;
  finished_at: string;
  epoch: string;
  destination: string;
  rows: {
    product_id: string | null;
    /** Left out of receipts from before removed records were kept, which all have `after`. */
    entity_id?: string;
    /** Null for a variant that the release no longer had, so that it was taken off. */
    after: ExportedEntity | null;
    before?: ExportedEntity | null;
    /** The release `before` was sent with. */
    before_release_id?: string | null;
  }[];
};

export type RollbackRequest = {
  source_id: string;
  user_id: string;
  request_key: string;
  release_id: string;
  fingerprint: string;
};

export type UnsentPublication = {
  id: string;
  release_id: string;
  name: string;
  targets: string[];
};

/** The states between the confirmation of a release and its outcome. */
export const UNSENT_STATES = [
  'confirming',
  'waiting_reviews',
  'waiting_approval',
  'scheduled',
  'publishing'
] as const satisfies readonly PublicationData['state'][];

export type ReleasesDatabase = {
  getEntityType(workspace: string, id: string): Promise<string | null>;
  /** Every record a release holds. */
  listRecords(id: string): Promise<RecordSequence[]>;
  /** The published releases that hold any of the records, newest first. */
  releasesOf(workspace: string, entityIds: readonly string[]): Promise<ReleasedRecord[]>;
  getRoots(id: string): Promise<Record<string, string>>;
  getRollbackState(target: string): Promise<RollbackTargetState | null>;
  setRollbackState(target: string, state: RollbackTargetState | null): Promise<void>;
  storeReceipt(receipt: ReleaseReceipt): Promise<void>;
  listReceipts(source: string): Promise<ReleaseReceipt[]>;
  listReceiptsOfRuns(runs: readonly string[]): Promise<ReleaseReceipt[]>;
  sentTargets(source: string): Promise<string[]>;
  reserveRollback(request: RollbackRequest): Promise<boolean>;
  getRollbackRequest(
    key: Pick<RollbackRequest, 'source_id' | 'user_id' | 'request_key'>
  ): Promise<RollbackRequest | null>;
  watchers(workspace: string, channel: string): Promise<string[]>;
  setWatch(workspace: string, channel: string, user: string, watch: boolean): Promise<void>;

  /** Makes a release without parts yet, and returns its number. To be used in a transaction. */
  createRelease(release: Omit<ReleaseDb, 'number' | 'revision'>): Promise<number>;
  addPart(workspace: string, release: string, part: NewChannelRelease): Promise<void>;
  /** Removes a part of which nothing was sent. */
  removePart(workspace: string, id: string): Promise<void>;
  getRelease(workspace: string, id: string): Promise<ReleaseDb | null>;
  /** Newest first, without those whose channels are all gone. */
  listReleases(
    workspace: string,
    filter: ReleaseListFilter & {
      group?: ReleaseGroup | undefined;
      offset: number;
      limit: number;
    }
  ): Promise<Omit<ReleaseDb, 'selection'>[]>;
  /** How many of them are in each group; those that ended without anything sent are only in `all`. */
  countReleases(workspace: string, filter: ReleaseListFilter): Promise<ReleaseGroupCounts>;
  /** The latest rollback that was sent of each of the releases; those without one are left out. */
  rolledBackBy(releases: readonly string[]): Promise<Map<string, { id: string; number: number }>>;
  /** How many products each of the releases changes on some target; those with none are left out. */
  countChanged(releases: readonly string[]): Promise<Map<string, number>>;
  /** What a release changes on its targets, for a page of the products the filter leaves. */
  listChanges(
    id: string,
    filter: ReleaseChangeFilter & { offset: number; limit: number }
  ): Promise<StoredChange[]>;
  /** How many products the filter leaves. */
  countChanges(id: string, filter: ReleaseChangeFilter): Promise<number>;
  /** The channel releases of releases, by channel and locale. */
  listParts(workspace: string, releases: readonly string[]): Promise<ReleaseSummary[]>;
  /**
   * Moves a release to its next revision, unless it changed since. Its parts are changed with
   * `updatePart` in the same transaction. Other products make what was resolved before not count.
   */
  updateRelease(
    workspace: string,
    id: string,
    revision: number,
    update: { due: Date | null; selection?: ReleaseSelection }
  ): Promise<boolean>;
  updatePart(workspace: string, id: string, update: PublicationUpdate): Promise<void>;
  dueReleases(at: Date, limit: number): Promise<{ workspace_id: string; id: string }[]>;
  /** The releases of a channel that are confirmed and not sent yet, with the targets they go to. */
  unsentPublications(workspace: string, channel: string): Promise<UnsentPublication[]>;
  /** The snapshots of the channel that are captured and not sent yet. */
  waitingSnapshots(workspace: string, channel: string): Promise<string[]>;
  getPolicy(workspace: string): Promise<ReleasePolicy>;
  setPolicy(workspace: string, policy: ReleasePolicy): Promise<void>;
  /** The latest that sent products, leaving out rollbacks and those that took products off. */
  previousPublished(
    workspace: string,
    channel: string,
    locale: string,
    id: string
  ): Promise<string | null>;
  /** The latest of each locale that sent products, or that rolled back what another sent. */
  latestPublished(workspace: string, channel: string): Promise<ReleaseSummary[]>;
  markPublished(id: string, at: Date): Promise<void>;
  getRequest(workspace: string, id: string): Promise<ReleaseRequest | null>;
  /** What the release was made from, also once its job has expired. */
  getCriteria(
    workspace: string,
    channel: string,
    id: string
  ): Promise<
    | (Pick<ReleaseRequest, 'selection' | 'created_by'> & {
        resolved: ResolvedCriteria | null;
      })
    | null
  >;
  getSummary(workspace: string, channel: string, id: string): Promise<ReleaseSummary | null>;
  list(workspace: string, channel: string, filter: ReleaseFilter): Promise<ReleaseSummary[]>;
  /** Only completes the release belonging to this job and only once. */
  complete(workspace: string, id: string, jobId: string, capture: ReleaseCapture): Promise<boolean>;
  readSnapshot(
    workspace: string,
    channel: string,
    locale: string,
    id: string
  ): Promise<string | null>;
};

export const releaseSummaryColumns = `r.id, r.channel_code, r.locale, r.name, r.created_by,
  r.created_at, r.captured_at, r.selected_products, r.excluded_products, r.records,
  r.publication, r.published_at, r.rollback_source_id, w.id AS release_id,
  (SELECT s.workspace_release_id FROM channel_release s
    WHERE s.id = r.rollback_source_id) AS rollback_release_id,
  (SELECT sw.number FROM channel_release s
    JOIN workspace_release sw ON sw.id = s.workspace_release_id
    WHERE s.id = r.rollback_source_id) AS rollback_release_number,
  w.number AS release_number, w.revision AS publication_revision,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM channel_release p
    WHERE p.workspace_release_id = w.id) AS release_parts,
  j.status AS job_status, j.error AS job_error`;

export const releaseSummaryTables = `channel_release r
  JOIN workspace_release w ON w.id = r.workspace_release_id
  LEFT JOIN job_run j ON j.id = r.job_run_id`;

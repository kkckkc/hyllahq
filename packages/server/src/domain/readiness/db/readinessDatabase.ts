import type {
  ChannelIssuesFilter,
  ReadinessIssue,
  ReadinessIssueCode,
  ReadinessSeverity
} from '@hyllahq/api-types/readinessContract';
import type { RecordReadiness } from '@hyllahq/api-types/recordBasics';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import type { ValueReachFilter } from '../../entities/db/entitiesDatabase';

export type ReadinessStatusRow = {
  channel: string;
  /** '' for a channel without an enabled locale */
  locale: string;
  status: RecordReadiness;
};

/** Which records changed: the listed ones, or without a list, all of the workspace. */
export type ReadinessSelector = { entityIds?: readonly string[] };

/** An attribute and the locale of its value; `''` for no attribute, and for no locale. */
export type IssueRead = readonly [attributeId: string, locale: string];

/** An issue of one record the channel is sent; those with the same key share the issue. */
export type StoredIssue = {
  channel: string;
  issue_key: string;
  entity_id: string;
  /** What a user has to be able to read of the record to be told of the issue */
  reads: readonly IssueRead[];
  issue: Omit<ReadinessIssue, 'entity_ids'>;
};

/** What one grant lets a user read: of which records, in which locales and of which attributes. */
export type IssueReach = ValueReachFilter;

export type IssueFilter = ChannelIssuesFilter & {
  channel: string;
  /**
   * Only issues of which every read is within one entry, all of its limits together. A value sent
   * from a fallback locale out of reach counts as missing. Left out, everything is.
   */
  reach?: readonly IssueReach[] | undefined;
};

export type IssueRow = { root_id: string; issue: ReadinessIssue };

export type IssueRecordRow = {
  root_id: string;
  issue_key: string;
  entity_id: string;
  issue: Omit<ReadinessIssue, 'entity_ids'>;
};
export type IssueCursor = Pick<IssueRecordRow, 'root_id' | 'issue_key' | 'entity_id'>;

/** An issue that any number of products have in the same way. */
export type IssueGroupRow = {
  /** Of one of the records; what differs between them is not to be shown */
  issue: Omit<ReadinessIssue, 'entity_ids'>;
  records: number;
  /** How many groups there are in all */
  total: number;
};

export type IssueCountRow = {
  severity: ReadinessSeverity;
  code: ReadinessIssueCode;
  /** Issues, with those that records of a product share counted once */
  issues: number;
  /** Lines of an export: an issue counts for each record that has it */
  records: number;
};

export type ReadinessDatabase = {
  /** Replaces every row and issue of the root record. Run in a transaction. */
  replaceForRoot(
    workspaceId: string,
    rootId: string,
    rows: ReadinessStatusRow[],
    issues?: readonly StoredIssue[]
  ): Promise<void>;
  listForRoot(workspaceId: string, rootId: string): Promise<ReadinessStatusRow[]>;

  /** The issues of a channel, blocking first, without those of archived records. */
  listIssues(
    workspaceId: string,
    filter: IssueFilter & { limit: number; offset: number }
  ): Promise<IssueRow[]>;
  /** The issues by what is wrong, blocking first, then by how many records have it. */
  listIssueGroups(
    workspaceId: string,
    filter: IssueFilter & { limit: number; offset: number }
  ): Promise<IssueGroupRow[]>;
  /** How many issues there are of each severity and kind. */
  countIssues(workspaceId: string, filter: IssueFilter): Promise<IssueCountRow[]>;
  /** The same issues for each record that has them, in an order that does not change. */
  listIssueRecords(
    workspaceId: string,
    filter: IssueFilter & { after?: IssueCursor | undefined; limit: number }
  ): Promise<IssueRecordRow[]>;
  /** How many products wait to be evaluated. */
  countStale(workspaceId: string): Promise<number>;

  /**
   * Queues the roots of the records to be evaluated again. Listed records go before those queued
   * because the whole workspace is.
   */
  markStale(
    workspaceId: string,
    selector: ReadinessSelector,
    token: string,
    now: Date
  ): Promise<void>;
  /**
   * Takes up to `limit` due records under `claim`; they are not due again until the lease ends.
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
};

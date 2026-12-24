import type { RecordReadiness } from '@hyllahq/api-types/entitiesContract';
import type { StaleEntity } from '../../../utils/staleEvaluator';

export type ReadinessStatusRow = {
  channel: string;
  /** '' for a channel without an enabled locale */
  locale: string;
  status: RecordReadiness;
};

/** Which records changed: the listed ones, or without a list, all of the workspace. */
export type ReadinessSelector = { entityIds?: readonly string[] };

export type ReadinessDatabase = {
  /** Replaces every row of the root record. Run in a transaction. */
  replaceForRoot(workspaceId: string, rootId: string, rows: ReadinessStatusRow[]): Promise<void>;
  listForRoot(workspaceId: string, rootId: string): Promise<ReadinessStatusRow[]>;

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

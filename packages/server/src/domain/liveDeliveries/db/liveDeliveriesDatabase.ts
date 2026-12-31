import type {
  LiveRunReason,
  LiveRunStatus,
  LiveSelection,
  WhenUnmatched
} from '@hyllahq/api-types/liveDelivery';
import type { DeliveryRunDb, DeliveryTargetDb } from '../../deliveries/db/deliveriesDatabase';

/**
 * How one delivery target is kept up to date. When, and whether it is paused, is kept by its job
 * schedule.
 */
export type LiveDeliveryDb = {
  id: string;
  workspace_id: string;
  /** That of its target, by which people are told of its runs. */
  name: string;
  /** Null sends everything the channel publishes. */
  selection: LiveSelection | null;
  when_unmatched: WhenUnmatched;
  run_unchanged: boolean;
  /** A scheduled full delivery came due while another delivery was underway, and is still to be sent. */
  full_due: boolean;
  owner_id: string;
  pause_reason: 'owner_access' | null;
  created_at: Date;
  updated_at: Date;
};

export type LiveRunDb = {
  id: string;
  live_delivery_id: string;
  job_run_id: string;
  status: LiveRunStatus;
  reason: LiveRunReason | null;
  /** What the outcome is compared by; null while it is running. */
  outcome: string | null;
  created_at: Date;
  finished_at: Date | null;
};

export type LiveTargetRunDb = { channel_code: string; target_name: string; run: DeliveryRunDb };

/** No method opens a transaction. */
export type LiveDeliveriesDatabase = {
  getDelivery(id: string): Promise<LiveDeliveryDb | null>;
  /** Reads it and locks it until the calling transaction ends. */
  getDeliveryForUpdate(id: string): Promise<LiveDeliveryDb | null>;
  getDeliveryOfTarget(targetId: string): Promise<LiveDeliveryDb | null>;
  /** Throws a `unique` DatabaseError when the target has one already. */
  createDelivery(delivery: LiveDeliveryDb, targetId: string): Promise<void>;
  /** Saves all but the workspace and the creation. */
  updateDelivery(delivery: LiveDeliveryDb): Promise<void>;
  deleteDelivery(id: string): Promise<void>;

  /** Null once its target is deleted. */
  getTarget(id: string): Promise<DeliveryTargetDb | null>;

  /** False when the job run has been recorded already. */
  createRun(run: LiveRunDb): Promise<boolean>;
  getRunByJob(jobRunId: string): Promise<LiveRunDb | null>;
  getRunForUpdate(id: string): Promise<LiveRunDb | null>;
  updateRun(run: LiveRunDb): Promise<void>;
  /** The runs that have not finished, oldest first. */
  unfinishedRuns(id: string): Promise<LiveRunDb[]>;
  /** The newest finished run that started before the given one. */
  previousRun(run: LiveRunDb): Promise<LiveRunDb | null>;
  /**
   * The deliveries the runs started, by channel and name of the target. Runs from before each target
   * had its own can have several.
   */
  targetRuns(runIds: readonly string[]): Promise<LiveTargetRunDb[]>;
  /** Keeps the newest run of each, which the next one is compared with. */
  deleteRunsBefore(before: Date): Promise<number>;
};

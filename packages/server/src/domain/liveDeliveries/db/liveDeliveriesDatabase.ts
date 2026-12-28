import type {
  LiveRunReason,
  LiveRunStatus,
  LiveSelection,
  WhenUnmatched
} from '@hyllahq/api-types/liveDeliveriesContract';
import type { DeliveryRunDb, DeliveryTargetDb } from '../../deliveries/db/deliveriesDatabase';

/** What is kept up to date. When, and whether it is paused, is kept by its job schedule. */
export type LiveDeliveryDb = {
  id: string;
  workspace_id: string;
  name: string;
  /** Null sends everything the channel of each target publishes. */
  selection: LiveSelection | null;
  when_unmatched: WhenUnmatched;
  run_unchanged: boolean;
  owner_id: string;
  pause_reason: 'owner_access' | 'no_targets' | null;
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
  /** By name; with a channel, those that reach a target of it. */
  listDeliveries(workspaceId: string, channelCode?: string): Promise<LiveDeliveryDb[]>;
  getDelivery(id: string): Promise<LiveDeliveryDb | null>;
  /** Reads it and locks it until the calling transaction ends. */
  getDeliveryForUpdate(id: string): Promise<LiveDeliveryDb | null>;
  /** The one the target belongs to. */
  getDeliveryOfTarget(targetId: string): Promise<LiveDeliveryDb | null>;
  createDelivery(delivery: LiveDeliveryDb): Promise<void>;
  /** Saves all but the workspace and the creation. */
  updateDelivery(delivery: LiveDeliveryDb): Promise<void>;
  deleteDelivery(id: string): Promise<void>;

  /** By channel and name. */
  listTargets(id: string): Promise<DeliveryTargetDb[]>;
  /** Replaces its targets. Throws a `unique` DatabaseError when one belongs to another. */
  setTargets(id: string, targetIds: readonly string[]): Promise<void>;

  /** False when the job run has been recorded already. */
  createRun(run: LiveRunDb): Promise<boolean>;
  getRunByJob(jobRunId: string): Promise<LiveRunDb | null>;
  getRunForUpdate(id: string): Promise<LiveRunDb | null>;
  updateRun(run: LiveRunDb): Promise<void>;
  /** The runs that have not finished, oldest first. */
  unfinishedRuns(id: string): Promise<LiveRunDb[]>;
  /** The newest finished run that started before the given one. */
  previousRun(run: LiveRunDb): Promise<LiveRunDb | null>;
  /** Newest first. */
  listRuns(
    id: string,
    limit: number,
    offset: number
  ): Promise<{ items: LiveRunDb[]; total: number }>;
  /** The deliveries the runs started, by channel and name of the target. */
  targetRuns(runIds: readonly string[]): Promise<LiveTargetRunDb[]>;
  /** Keeps the newest run of each, which the next one is compared with. */
  deleteRunsBefore(before: Date): Promise<number>;
};

import type { JobRecurrence } from '../jobRecurrence';

export type JobRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type JobServerDb = {
  id: string;
  name: string;
  instance_id: string;
  status: 'available' | 'unavailable';
  last_seen_at: Date;
};

export type JobScheduleDb = {
  id: string;
  name: string;
  job_type: string;
  payload: Record<string, unknown>;
  priority: number;
  max_attempts: number;
  recurrence: JobRecurrence;
  enabled: boolean;
  next_occurrence_at: Date;
  created_at: Date;
  updated_at: Date;
};

export type JobRunDbCreate = {
  id: string;
  schedule_id: string | null;
  job_type: string;
  payload: Record<string, unknown>;
  /** Lower runs first. */
  priority: number;
  planned_at: Date;
  created_at: Date;
  max_attempts: number;
  dedupe_key: string | null;
};

export type JobRunDb = JobRunDbCreate & {
  status: JobRunStatus;
  started_at: Date | null;
  completed_at: Date | null;
  attempt_count: number;
  worker_id: string | null;
  lease_token: string | null;
  lease_expires_at: Date | null;
  result: Record<string, unknown> | null;
  error: string | null;
};

export type JobRunClaimInput = {
  jobTypes: string[];
  workerId: string;
  leaseToken: string;
  now: Date;
  leaseExpiresAt: Date;
};

/** How a running attempt ended. A queued status means it will run again. */
export type JobRunSettlement = {
  status: 'succeeded' | 'failed' | 'queued';
  planned_at?: Date;
  result?: Record<string, unknown> | null;
  error?: string | null;
  /** Gives the attempt back, for runs interrupted through no fault of their own. */
  refundAttempt?: boolean;
};

export type JobRunFilter = {
  status?: JobRunStatus;
  jobType?: string;
  scheduleId?: string;
  limit: number;
  offset: number;
};

/**
 * No method opens a transaction. Call writes through `db.core.transaction`, which on SQLite also
 * keeps them out of other transactions on the shared connection.
 */
export type JobsDatabase = {
  /** Replaces any earlier registration with the same id. */
  registerServer(server: JobServerDb): Promise<void>;
  /** False if another instance has since registered with the id. */
  updateServerStatus(
    id: string,
    instanceId: string,
    status: JobServerDb['status'],
    at: Date
  ): Promise<boolean>;
  listServers(): Promise<JobServerDb[]>;

  /** Returns false if a schedule with the name exists. */
  createSchedule(schedule: JobScheduleDb): Promise<boolean>;
  updateSchedule(schedule: JobScheduleDb): Promise<void>;
  getSchedule(id: string): Promise<JobScheduleDb | null>;
  getScheduleByName(name: string): Promise<JobScheduleDb | null>;
  listSchedules(): Promise<JobScheduleDb[]>;
  /** Enabled and due. Within a transaction they stay locked, and locked ones are skipped. */
  lockDueSchedules(now: Date): Promise<JobScheduleDb[]>;

  /**
   * Returns false if the dedupe key is taken, or the schedule already has a queued or running run.
   */
  createRun(run: JobRunDbCreate): Promise<boolean>;
  getRun(id: string): Promise<JobRunDb | null>;
  getRunByDedupeKey(jobType: string, dedupeKey: string): Promise<JobRunDb | null>;
  getActiveScheduleRun(scheduleId: string): Promise<JobRunDb | null>;
  /** Newest first. */
  listRuns(filter: JobRunFilter): Promise<{ items: JobRunDb[]; total: number }>;
  cancelQueuedRun(id: string, at: Date): Promise<boolean>;

  /** Leases the next due run, or returns null. Safe with concurrent workers. */
  claimRun(input: JobRunClaimInput): Promise<JobRunDb | null>;
  /** False if the lease has expired or been taken over. */
  extendLease(id: string, leaseToken: string, now: Date, expiresAt: Date): Promise<boolean>;
  /** False if the lease has expired or been taken over. */
  settleRun(
    id: string,
    leaseToken: string,
    now: Date,
    settlement: JobRunSettlement
  ): Promise<boolean>;
  /** Running runs whose lease has expired, locked like due schedules. */
  lockExpiredRuns(now: Date): Promise<JobRunDb[]>;
  /** Requeues or fails a run returned by lockExpiredRuns. */
  releaseExpiredRun(id: string, now: Date, retryAt: Date | null, error: string): Promise<void>;
  /** Deletes succeeded, failed and cancelled runs completed before the given time. */
  deleteFinishedRunsBefore(before: Date): Promise<number>;
};

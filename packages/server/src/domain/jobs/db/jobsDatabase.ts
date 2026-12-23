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
  /** The workspace a run started by a user belongs to; null for system runs. */
  workspace_id?: string | null;
  /** The user who started the run. */
  created_by?: string | null;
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
  workspace_id: string | null;
  created_by: string | null;
  /** How many records the run will process, when it is known. */
  progress_total: number | null;
  progress_done: number;
  progress_changed: number;
  progress_failed: number;
  /** Records skipped because nothing changed since they were last applied. */
  progress_unchanged: number;
  /** Records with values that were proposed for review instead of written. */
  progress_proposed: number;
  /** Where a resumed or retried run continues, as the handler last committed it. */
  checkpoint: unknown;
  cancel_requested_at: Date | null;
};

/** Saved with the work it describes, in the same transaction. */
export type JobProgressUpdate = {
  /** Added to the counts so far. */
  done: number;
  changed: number;
  failed: number;
  unchanged: number;
  proposed: number;
  /** Replaces the total when given. */
  total?: number | null;
  checkpoint: unknown;
};

export type JobRecordErrorDb = {
  run_id: string;
  seq: number;
  /** Where the record is in the input, e.g. `row 12`. */
  record_ref: string;
  /** How the input names the record, e.g. its identifier. */
  record_key: string | null;
  entity_id: string | null;
  /** The value that failed, as `attribute:locale:channel`, when it is one value. */
  field: string | null;
  code: string;
  message: string;
  created_at: Date;
};

export type JobRecordErrorInput = Omit<JobRecordErrorDb, 'run_id' | 'seq' | 'created_at'>;

export type JobRunClaimInput = {
  jobTypes: string[];
  workerId: string;
  leaseToken: string;
  now: Date;
  leaseExpiresAt: Date;
};

/** How a running attempt ended. A queued status means it will run again. */
export type JobRunSettlement = {
  status: 'succeeded' | 'failed' | 'cancelled' | 'queued';
  planned_at?: Date;
  result?: Record<string, unknown> | null;
  error?: string | null;
  /** Gives the attempt back, for runs interrupted through no fault of their own. */
  refundAttempt?: boolean;
};

export type JobRunFilter = {
  status?: JobRunStatus;
  jobType?: string;
  /** Only runs whose type starts with one of these, e.g. `import.`. */
  jobTypePrefixes?: readonly string[];
  scheduleId?: string;
  workspaceId?: string;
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
  /** Its runs are kept, no longer tied to it. False if there is no such schedule. */
  deleteSchedule(id: string): Promise<boolean>;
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
  /** Reads a run and locks it until the calling transaction ends. */
  getRunForUpdate(id: string): Promise<JobRunDb | null>;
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
  /**
   * Saves progress and checkpoint, and appends the record errors, if the lease is still held.
   * False otherwise, so the caller can roll back the work it did in the same transaction.
   */
  saveProgress(
    id: string,
    leaseToken: string,
    now: Date,
    update: JobProgressUpdate,
    errors: JobRecordErrorInput[]
  ): Promise<boolean>;
  /** In `seq` order, after the given one. */
  listRecordErrors(runId: string, afterSeq: number, limit: number): Promise<JobRecordErrorDb[]>;
  /**
   * A queued run is cancelled at once; a running one is asked to stop, which its worker sees at
   * the next heartbeat. False if the run is finished.
   */
  requestCancel(id: string, at: Date): Promise<boolean>;
  /** Whether a user asked a running run to stop. */
  isCancelRequested(id: string): Promise<boolean>;
  /**
   * Queues a failed or cancelled run again, keeping its checkpoint, progress and errors, with one
   * more attempt. False if the run is not failed or cancelled.
   */
  resumeRun(id: string, now: Date): Promise<boolean>;
  /** Deletes succeeded, failed and cancelled runs completed before the given time. */
  deleteFinishedRunsBefore(before: Date): Promise<number>;
};

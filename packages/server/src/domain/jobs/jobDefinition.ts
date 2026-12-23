import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { JobRecordErrorInput, JobRunDb } from './db/jobsDatabase';

/** What one chunk of work did, saved in the transaction that did it. */
export type JobChunk = {
  /** Records processed in the chunk, failed ones included. */
  done: number;
  changed?: number;
  failed?: number;
  /** Records skipped because nothing changed since they were last applied. */
  unchanged?: number;
  /** Records with values proposed for review instead of written. */
  proposed?: number;
  /** Replaces the total when given. */
  total?: number | null;
  /** Where to continue after this chunk; given to the handler again on a retry or resume. */
  checkpoint: unknown;
  errors?: JobRecordErrorInput[];
};

export type JobContext<TPayload> = {
  runId: string;
  payload: TPayload;
  attempt: number;
  /** Aborted on timeout, shutdown, a lost lease or when a user cancels. Stop when it is. */
  signal: AbortSignal;
  /** The workspace of a run a user started; null for system runs. */
  workspaceId: string | null;
  /** The user who started the run. */
  createdBy: string | null;
  /**
   * The checkpoint of the last committed chunk: null on a first run, else where a retried or
   * resumed run continues. Updated by `commitChunk`.
   */
  checkpoint: unknown;
  /**
   * Runs one chunk of work in a transaction that also saves its progress, checkpoint and record
   * errors, so a chunk is applied exactly once however often the run is retried or resumed.
   * Throws `LeaseLostError`, and rolls the chunk back, if the run is no longer this worker's.
   */
  commitChunk: (work: (tx: DatabaseAdapter) => Promise<JobChunk>) => Promise<void>;
};

/**
 * A run can execute more than once, so handlers must be safe to repeat: do the work in
 * `commitChunk` and continue from `checkpoint`. On SQLite, keep transactions short: lease
 * heartbeats wait for them.
 */
export type JobDefinition<TPayload = unknown> = {
  type: string;
  payloadSchema: z.ZodType<TPayload>;
  /** For one-off runs, default 3. Scheduled runs take theirs from the schedule. */
  maxAttempts?: number;
  handler: (context: JobContext<TPayload>) => Promise<Record<string, unknown> | null | undefined>;
  /** Called once a run has failed with no attempts left; not for cancelled runs. */
  onFailed?: (run: JobRunDb) => Promise<void>;
};

export const DEFAULT_MAX_ATTEMPTS = 3;

/** The run was given up by this worker, so the work of the chunk was not kept. */
export class LeaseLostError extends Error {
  constructor() {
    super('The run is no longer leased by this worker');
  }
}

/** Lets definitions with different payloads be collected in one list. */
// biome-ignore lint/suspicious/noExplicitAny: the payload is validated before the handler is called
export type AnyJobDefinition = JobDefinition<any>;

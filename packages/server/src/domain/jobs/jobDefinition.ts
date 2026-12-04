import type { z } from 'zod';

export type JobContext<TPayload> = {
  runId: string;
  payload: TPayload;
  attempt: number;
  /** Aborted on timeout, shutdown or a lost lease. Stop side effects when it is. */
  signal: AbortSignal;
};

/**
 * A run can execute more than once, so handlers must be safe to repeat. On SQLite, keep
 * transactions short: lease heartbeats wait for them.
 */
export type JobDefinition<TPayload = unknown> = {
  type: string;
  payloadSchema: z.ZodType<TPayload>;
  /** For one-off runs, default 3. Scheduled runs take theirs from the schedule. */
  maxAttempts?: number;
  handler: (context: JobContext<TPayload>) => Promise<Record<string, unknown> | null | undefined>;
};

export const DEFAULT_MAX_ATTEMPTS = 3;

/** Lets definitions with different payloads be collected in one list. */
// biome-ignore lint/suspicious/noExplicitAny: the payload is validated before the handler is called
export type AnyJobDefinition = JobDefinition<any>;

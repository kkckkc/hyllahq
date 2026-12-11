import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { JobRunDb } from './db/jobsDatabase';
import { DEFAULT_MAX_ATTEMPTS, type JobDefinition } from './jobDefinition';

export const DEFAULT_PRIORITY = 5;

export type EnqueueOptions = {
  plannedAt?: Date;
  priority?: number;
  /** A second run of the type with the same key is not created while the first is kept. */
  dedupeKey?: string;
  /** The workspace the run belongs to, which its users can follow. */
  workspaceId?: string;
  /** The user who starts the run. */
  createdBy?: string;
  now?: Date;
};

/**
 * Queues a one-off run. Pass a transaction's adapter to queue it only if the transaction commits.
 */
export const enqueueJob = <TPayload extends Record<string, unknown>>(
  db: DatabaseAdapter,
  definition: Pick<JobDefinition<TPayload>, 'type' | 'payloadSchema' | 'maxAttempts'>,
  payload: TPayload,
  options: EnqueueOptions = {}
): Promise<JobRunDb> =>
  db.core.transaction(async tx => {
    const now = options.now ?? new Date();
    const id = randomUUID();
    const created = await tx.jobs.createRun({
      id,
      schedule_id: null,
      job_type: definition.type,
      payload: definition.payloadSchema.parse(payload),
      priority: options.priority ?? DEFAULT_PRIORITY,
      planned_at: options.plannedAt ?? now,
      created_at: now,
      max_attempts: definition.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      dedupe_key: options.dedupeKey ?? null,
      workspace_id: options.workspaceId ?? null,
      created_by: options.createdBy ?? null
    });
    return (
      created
        ? await tx.jobs.getRun(id)
        : await tx.jobs.getRunByDedupeKey(definition.type, options.dedupeKey!)
    )!;
  });

import { notifyJobFailed } from '../notifications/jobFailedNotification';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import type { JobRunDb, JobScheduleDb } from './db/jobsDatabase';
import { DEFAULT_PRIORITY } from './enqueueJob';
import { DEFAULT_MAX_ATTEMPTS } from './jobDefinition';
import { type JobRecurrence, nextOccurrence } from './jobRecurrence';
import { retryDelayMs } from './jobRetry';

export type SystemSchedule = {
  name: string;
  jobType: string;
  recurrence: JobRecurrence;
  payload?: Record<string, unknown>;
  priority?: number;
  /** Default 3. */
  maxAttempts?: number;
  /** Run as soon as the schedule is first created. */
  runOnCreate?: boolean;
};

/**
 * Creates or updates the schedules defined in code. Whether a schedule is enabled is left alone,
 * as is its next occurrence unless the recurrence changed.
 */
export const ensureSystemSchedules = async (
  db: DatabaseAdapter,
  schedules: SystemSchedule[],
  now = new Date()
) => {
  for (const schedule of schedules) {
    const definition = {
      job_type: schedule.jobType,
      recurrence: schedule.recurrence,
      payload: schedule.payload ?? {},
      priority: schedule.priority ?? DEFAULT_PRIORITY,
      max_attempts: schedule.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    };
    const next = nextOccurrence(schedule.recurrence, now);

    await db.core.transaction(async tx => {
      const created = await tx.jobs.createSchedule({
        ...definition,
        id: randomUUID(),
        name: schedule.name,
        enabled: true,
        next_occurrence_at: schedule.runOnCreate ? now : next,
        created_at: now,
        updated_at: now
      });
      if (created) return;

      const existing = (await tx.jobs.getScheduleByName(schedule.name))!;
      const unchanged = Object.entries(definition).every(([key, value]) =>
        isDeepStrictEqual(existing[key as keyof JobScheduleDb], value)
      );
      if (unchanged) return;

      await tx.jobs.updateSchedule({
        ...existing,
        ...definition,
        next_occurrence_at: isDeepStrictEqual(existing.recurrence, schedule.recurrence)
          ? existing.next_occurrence_at
          : next,
        updated_at: now
      });
    });
  }
};

const scheduledRun = (schedule: JobScheduleDb, now: Date) => ({
  id: randomUUID(),
  schedule_id: schedule.id,
  job_type: schedule.job_type,
  payload: schedule.payload,
  priority: schedule.priority,
  planned_at: now,
  created_at: now,
  max_attempts: schedule.max_attempts,
  dedupe_key: null
});

/**
 * Queues a run for each due schedule. Missed occurrences give a single run, and none is added
 * while the previous one is unfinished.
 */
export const materializeDueSchedules = (db: DatabaseAdapter, now: Date) =>
  db.core.transaction(async tx => {
    let created = 0;
    for (const schedule of await tx.jobs.lockDueSchedules(now)) {
      if (await tx.jobs.createRun(scheduledRun(schedule, now))) created++;
      await tx.jobs.updateSchedule({
        ...schedule,
        next_occurrence_at: nextOccurrence(schedule.recurrence, now),
        updated_at: now
      });
    }
    return created;
  });

/** Runs a schedule now. Returns its unfinished run instead if there is one. */
export const triggerSchedule = (
  db: DatabaseAdapter,
  id: string,
  now = new Date()
): Promise<JobRunDb | null> =>
  db.core.transaction(async tx => {
    const schedule = await tx.jobs.getSchedule(id);
    if (!schedule) return null;
    await tx.jobs.createRun(scheduledRun(schedule, now));
    return tx.jobs.getActiveScheduleRun(id);
  });

/** Occurrences missed while a schedule was disabled are not made up. */
export const setScheduleEnabled = (
  db: DatabaseAdapter,
  id: string,
  enabled: boolean,
  now = new Date()
): Promise<JobScheduleDb | null> =>
  db.core.transaction(async tx => {
    const schedule = await tx.jobs.getSchedule(id);
    if (!schedule || schedule.enabled === enabled) return schedule;
    await tx.jobs.updateSchedule({
      ...schedule,
      enabled,
      next_occurrence_at: enabled
        ? nextOccurrence(schedule.recurrence, now)
        : schedule.next_occurrence_at,
      updated_at: now
    });
    return tx.jobs.getSchedule(id);
  });

/** Requeues, or fails, runs whose worker stopped extending the lease. */
export const recoverExpiredRuns = (db: DatabaseAdapter, now: Date) =>
  db.core.transaction(async tx => {
    const expired = await tx.jobs.lockExpiredRuns(now);
    for (const run of expired) {
      const retryAt =
        run.attempt_count < run.max_attempts
          ? new Date(now.getTime() + retryDelayMs(run.attempt_count))
          : null;
      await tx.jobs.releaseExpiredRun(run.id, now, retryAt, 'Worker lease expired');
      if (retryAt === null) await notifyJobFailed(tx, run);
    }
    return expired.length;
  });

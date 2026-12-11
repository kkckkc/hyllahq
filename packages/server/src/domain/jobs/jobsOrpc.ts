import type { JobRun, JobSchedule } from '@hyllahq/api-types/jobsContract';
import { jobsContract } from '@hyllahq/api-types/jobsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import type { JobRunDb, JobScheduleDb } from './db/jobsDatabase';
import { setScheduleEnabled, triggerSchedule } from './scheduling';

/** A server that has not pinged for this long is considered gone. */
const SERVER_STALE_MS = 120_000;

type JobsContext = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(jobsContract).$context<JobsContext>().use(enforceAccess);

/** Only administrators, which the contract declares and `enforceAccess` checks. */
const router = base;

const toSchedule = ({ payload: _, ...schedule }: JobScheduleDb): JobSchedule => ({
  ...schedule,
  next_occurrence_at: schedule.next_occurrence_at.toISOString(),
  created_at: schedule.created_at.toISOString(),
  updated_at: schedule.updated_at.toISOString()
});

const toRun = (run: JobRunDb): JobRun => ({
  id: run.id,
  schedule_id: run.schedule_id,
  job_type: run.job_type,
  payload: run.payload,
  priority: run.priority,
  status: run.status,
  planned_at: run.planned_at.toISOString(),
  created_at: run.created_at.toISOString(),
  started_at: run.started_at?.toISOString() ?? null,
  completed_at: run.completed_at?.toISOString() ?? null,
  attempt_count: run.attempt_count,
  max_attempts: run.max_attempts,
  worker_id: run.worker_id,
  result: run.result,
  error: run.error,
  workspace_id: run.workspace_id,
  progress: {
    total: run.progress_total,
    done: run.progress_done,
    changed: run.progress_changed,
    failed: run.progress_failed,
    unchanged: run.progress_unchanged
  },
  cancel_requested: run.cancel_requested_at !== null
});

const found = <T>(value: T | null): T => {
  if (value === null) throw new ORPCError('NOT_FOUND');
  return value;
};

const jobsRouter = router.router({
  jobs: {
    servers: {
      list: router.jobs.servers.list.handler(async ({ context }) =>
        (await context.db.jobs.listServers()).map(server => ({
          id: server.id,
          name: server.name,
          status:
            Date.now() - server.last_seen_at.getTime() > SERVER_STALE_MS
              ? ('unavailable' as const)
              : server.status,
          last_seen_at: server.last_seen_at.toISOString()
        }))
      )
    },
    schedules: {
      list: router.jobs.schedules.list.handler(async ({ context }) =>
        (await context.db.jobs.listSchedules()).map(toSchedule)
      ),
      update: router.jobs.schedules.update.handler(async ({ input, context }) =>
        toSchedule(found(await setScheduleEnabled(context.db, input.id, input.enabled)))
      ),
      run: router.jobs.schedules.run.handler(async ({ input, context }) =>
        toRun(found(await triggerSchedule(context.db, input.id)))
      )
    },
    runs: {
      list: router.jobs.runs.list.handler(async ({ input, context }) => {
        const { items, total } = await context.db.jobs.listRuns({
          status: input.status,
          jobType: input.job_type,
          scheduleId: input.schedule_id,
          limit: input.limit,
          offset: input.offset
        });
        return { items: items.map(toRun), total };
      }),
      get: router.jobs.runs.get.handler(async ({ input, context }) =>
        toRun(found(await context.db.jobs.getRun(input.id)))
      ),
      cancel: router.jobs.runs.cancel.handler(async ({ input, context }) => {
        const cancelled = await context.db.core.transaction(tx =>
          tx.jobs.requestCancel(input.id, new Date())
        );
        const run = found(await context.db.jobs.getRun(input.id));
        if (!cancelled) {
          throw new ORPCError('CONFLICT', {
            message: 'Only queued or running runs can be cancelled'
          });
        }
        return toRun(run);
      })
    }
  }
});

export const createJobsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(jobsRouter, event => ({
    db,
    event: event as AuthenticatedEvent
  }));

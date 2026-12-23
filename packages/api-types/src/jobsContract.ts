import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const jobRunStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);

const recurrenceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('interval'),
    minutes: z.number().int().positive()
  }),
  z.object({ type: z.literal('daily'), timeUtc: z.string() }),
  z.object({
    type: z.literal('weekly'),
    weekdayUtc: z.number().int().min(0).max(6),
    timeUtc: z.string()
  }),
  z.object({
    type: z.literal('weekdays'),
    weekdaysUtc: z.array(z.number().int().min(0).max(6)).min(1),
    timeUtc: z.string()
  })
]);

const jobServerSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['available', 'unavailable']),
  last_seen_at: z.string()
});

const jobScheduleSchema = z.object({
  id: z.string(),
  name: z.string(),
  job_type: z.string(),
  priority: z.number().int(),
  recurrence: recurrenceSchema,
  enabled: z.boolean(),
  next_occurrence_at: z.string(),
  created_at: z.string(),
  updated_at: z.string()
});

const jobRunSchema = z.object({
  id: z.string(),
  schedule_id: z.string().nullable(),
  job_type: z.string(),
  payload: z.record(z.string(), z.unknown()),
  priority: z.number().int(),
  status: jobRunStatusSchema,
  planned_at: z.string(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  attempt_count: z.number().int(),
  max_attempts: z.number().int(),
  worker_id: z.string().nullable(),
  result: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
  workspace_id: z.string().nullable().describe('Set for runs a user started in a workspace'),
  progress: z.object({
    total: z.number().int().nullable(),
    done: z.number().int(),
    changed: z.number().int(),
    failed: z.number().int(),
    unchanged: z.number().int()
  }),
  cancel_requested: z.boolean()
});

const byId = z.object({ id: z.string() });

/** Administrators only. */
export const jobsContract = {
  jobs: {
    servers: {
      list: oc
        .meta(access('admin'))
        .route({ method: 'GET', path: '/jobs/servers' })
        .output(z.array(jobServerSchema))
    },
    schedules: {
      list: oc
        .meta(access('admin'))
        .route({ method: 'GET', path: '/jobs/schedules' })
        .output(z.array(jobScheduleSchema)),
      update: oc
        .meta(access('admin'))
        .route({ method: 'PATCH', path: '/jobs/schedules/{id}' })
        .input(byId.extend({ enabled: z.boolean() }))
        .output(jobScheduleSchema),
      run: oc
        .meta(access('admin'))
        .route({ method: 'POST', path: '/jobs/schedules/{id}/run' })
        .input(byId)
        .output(jobRunSchema)
    },
    runs: {
      list: oc
        .meta(access('admin'))
        .route({ method: 'GET', path: '/jobs/runs' })
        .input(
          z.object({
            status: jobRunStatusSchema.optional(),
            job_type: z.string().optional(),
            schedule_id: z.string().optional(),
            limit: z.coerce.number().int().min(1).max(100).default(50),
            offset: z.coerce.number().int().min(0).default(0)
          })
        )
        .output(z.object({ items: z.array(jobRunSchema), total: z.number().int() })),
      get: oc
        .meta(access('admin'))
        .route({ method: 'GET', path: '/jobs/runs/{id}' })
        .input(byId)
        .output(jobRunSchema),
      cancel: oc
        .meta(access('admin'))
        .route({
          method: 'POST',
          path: '/jobs/runs/{id}/cancel',
          description: 'A queued run is cancelled at once; a running one is asked to stop'
        })
        .input(byId)
        .output(jobRunSchema)
    }
  }
};

export type JobRun = z.infer<typeof jobRunSchema>;
export type JobSchedule = z.infer<typeof jobScheduleSchema>;

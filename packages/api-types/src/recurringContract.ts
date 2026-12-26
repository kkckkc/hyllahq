import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { entitySearchFilterSchema } from './entitiesContract';
import { recordFilterSchema } from './recordFilter';
import { releaseSelectionSchema, savedReleaseSelectionSchema } from './releasesContract';

export const RECURRING_JOB_TYPE = 'recurring.run';

/** The shortest time between runs of a recurring definition. */
export const MIN_RECURRING_INTERVAL_MINUTES = 5;

const timeUtc = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time as HH:mm, in UTC');

export const recurringRecurrenceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('interval'),
    minutes: z.number().int().min(MIN_RECURRING_INTERVAL_MINUTES).max(525_600)
  }),
  z.object({ type: z.literal('daily'), timeUtc }),
  z.object({
    type: z.literal('weekdays'),
    weekdaysUtc: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine(days => new Set(days).size === days.length, 'Use each day only once')
      .describe('0 is Sunday'),
    timeUtc
  })
]);
export type RecurringRecurrence = z.infer<typeof recurringRecurrenceSchema>;

const releaseSubject = {
  kind: z.literal('release'),
  channel: z.string(),
  name: z.string().trim().min(1).max(100),
  locale: z.string().max(35).describe('The locale of the values; empty for none'),
  targets: z.array(z.string()).min(1).max(100)
};
const publicationSubject = z.object({
  kind: z.literal('publication'),
  publication_id: z
    .string()
    .describe('Each run makes a version from what this publication selects at that time')
});

export const recurringSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ ...releaseSubject, selection: releaseSelectionSchema }),
  publicationSubject
]);
export type RecurringSubject = z.infer<typeof recurringSubjectSchema>;

const savedSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ ...releaseSubject, selection: savedReleaseSelectionSchema }),
  publicationSubject
]);

/** Why a run made nothing. */
export const RECURRING_SKIP_REASONS = [
  'no_matches',
  'nothing_eligible',
  'unchanged',
  'waiting_unchanged',
  'in_progress'
] as const;
/** Why a run could not do its work. */
export const RECURRING_FAILURE_REASONS = [
  'view_unavailable',
  'broken_criteria',
  'not_scored',
  'not_ready',
  'too_many_matches',
  'locale_gone',
  'no_targets',
  'nothing_selected',
  'not_connected',
  'owner_access',
  'delivery',
  'error'
] as const;
export const recurringReasonSchema = z.enum([
  ...RECURRING_SKIP_REASONS,
  ...RECURRING_FAILURE_REASONS
]);
export type RecurringReason = z.infer<typeof recurringReasonSchema>;

export const recurringRunSchema = z.object({
  id: z.string(),
  status: z
    .enum([
      'waiting',
      'publishing',
      'published',
      'partial',
      'skipped',
      'failed',
      'replaced',
      'cancelled'
    ])
    .describe(
      'waiting: the release waits for sign-off; replaced: a later run made a newer release before that'
    ),
  reason: recurringReasonSchema.nullable().describe('Why it was skipped or failed'),
  release_id: z.string().nullable(),
  version: z.number().int().nullable().describe('The version made of a workspace publication'),
  matched: z.number().int().nullable().describe('Records that were named or matched'),
  sent: z.number().int().nullable(),
  held_back: z.number().int().nullable().describe('Matched records that were not eligible'),
  created_at: z.string()
});
export type RecurringRun = z.infer<typeof recurringRunSchema>;

export const recurringDefinitionSchema = z.object({
  id: z.string(),
  subject: savedSubjectSchema,
  criteria: z
    .object({
      record_filter: recordFilterSchema.nullable(),
      filter: entitySearchFilterSchema
        .nullable()
        .optional()
        .describe('Left out when it cannot say the same')
        .meta({ deprecated: true }),
      view: z.string().nullable().describe('The name of the saved view that is followed')
    })
    .nullable()
    .describe('What a release searches for now; null for named records and publications'),
  recurrence: recurringRecurrenceSchema,
  run_unchanged: z
    .boolean()
    .describe('Also publishes when nothing changed since the previous published run'),
  owner: z.object({ id: z.string(), name: z.string() }).describe('Runs act as this user'),
  paused: z.boolean(),
  pause_reason: z
    .enum(['owner_access'])
    .nullable()
    .describe('Set when it was paused because its owner may no longer publish'),
  running: z.boolean(),
  next_run_at: z.string().nullable().describe('Null while paused'),
  latest_run: recurringRunSchema.nullable()
});
export type RecurringDefinition = z.infer<typeof recurringDefinitionSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const params = workspaceParam.extend({ id: z.string() });
const settings = {
  subject: recurringSubjectSchema,
  recurrence: recurringRecurrenceSchema,
  run_unchanged: z.boolean().default(false)
};
const path = '/workspaces/{workspace}/recurring';
const publisher = access({ capability: 'schema.edit' });
/** Runs act as whoever does this, so it has to be a person. */
const person = access({ capability: 'schema.edit', session: true });

/** Releases and workspace publications that are made on a schedule. */
export const recurringContract = {
  recurring: {
    list: oc
      .meta(publisher)
      .route({
        method: 'GET',
        path,
        description: 'Recurring releases and publications. Requires workspace-wide record access.'
      })
      .input(
        workspaceParam.extend({
          channel: z.string().optional(),
          publication_id: z.string().optional()
        })
      )
      .output(z.array(recurringDefinitionSchema)),
    create: oc
      .meta(person)
      .route({
        method: 'POST',
        path,
        successStatus: 201,
        description: 'Saves a release or publication to repeat. Its runs act as the caller.'
      })
      .input(workspaceParam.extend(settings))
      .output(recurringDefinitionSchema),
    update: oc
      .meta(person)
      .route({
        method: 'PUT',
        path: `${path}/{id}`,
        description:
          'Changes later runs, which then act as the caller. What earlier runs made stays as it is.'
      })
      .input(params.extend(settings))
      .output(recurringDefinitionSchema),
    delete: oc
      .meta(publisher)
      .route({
        method: 'DELETE',
        path: `${path}/{id}`,
        description: 'Stops repeating. The releases and versions that were made stay.'
      })
      .input(params)
      .output(z.object({ ok: z.boolean() })),
    pause: oc
      .meta(publisher)
      .route({ method: 'POST', path: `${path}/{id}/pause` })
      .input(params)
      .output(recurringDefinitionSchema),
    resume: oc
      .meta(person)
      .route({
        method: 'POST',
        path: `${path}/{id}/resume`,
        description:
          'Continues with the next occurrence. When it was paused as its owner lost access, the caller becomes the owner.'
      })
      .input(params)
      .output(recurringDefinitionSchema),
    run: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/{id}/run`,
        successStatus: 202,
        description: 'Runs it now, also while it is paused. Does nothing while a run is underway.'
      })
      .input(params)
      .output(recurringDefinitionSchema),
    runs: oc
      .meta(publisher)
      .route({ method: 'GET', path: `${path}/{id}/runs`, description: 'Newest first' })
      .input(
        params.extend({
          limit: z.coerce.number().int().min(1).max(100).default(20),
          offset: z.coerce.number().int().nonnegative().default(0)
        })
      )
      .output(z.object({ items: z.array(recurringRunSchema), total: z.number().int() }))
  }
};

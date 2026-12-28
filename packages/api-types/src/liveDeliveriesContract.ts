import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { DELIVERY_CRITERIA_REASONS, deliveryRunSchema } from './deliveriesContract';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { recurringRecurrenceSchema } from './recurringContract';

/** The job that starts a delivery to each target of a live delivery. */
export const LIVE_DELIVERY_JOB_TYPE = 'live-delivery.run';

const selectionFields = z.object({
  entity_type_id: z.string(),
  record_filter: recordFilterInputSchema
    .optional()
    .describe(
      "Completeness and readiness are always those of each target's own channel and locale, and readiness can only ask for ready records, among conditions that must all hold"
    ),
  view_id: z.string().optional().describe('A saved view whose criteria are used as they are then')
});

/** Which products are sent: those the criteria match when it runs. */
export const liveSelectionSchema = selectionFields.refine(
  ({ record_filter, view_id }) => (record_filter === undefined) !== (view_id === undefined),
  { message: 'Give one of record_filter or view_id' }
);
export const savedLiveSelectionSchema = selectionFields.extend({
  record_filter: recordFilterSchema.optional()
});
export type LiveSelection = z.infer<typeof savedLiveSelectionSchema>;

export const whenUnmatchedSchema = z
  .enum(['remove', 'keep'])
  .describe(
    'What happens to a product a target holds that no longer matches: it is taken off as an archived one is, or left there without further updates. Formats that replace the whole file drop it either way'
  );
export type WhenUnmatched = z.infer<typeof whenUnmatchedSchema>;

/** Why a run started nothing, or came to nothing as a whole. */
export const LIVE_RUN_REASONS = ['owner_access', 'no_targets', 'disabled', 'error'] as const;
export const liveRunReasonSchema = z.enum(LIVE_RUN_REASONS);
export type LiveRunReason = z.infer<typeof liveRunReasonSchema>;

export const liveRunStatusSchema = z
  .enum(['running', 'sent', 'partial', 'skipped', 'failed'])
  .describe('partial: some of the targets failed');
export type LiveRunStatus = z.infer<typeof liveRunStatusSchema>;

export const liveRunSchema = z.object({
  id: z.string(),
  status: liveRunStatusSchema,
  reason: liveRunReasonSchema.nullable().describe('Why no target was sent anything'),
  created_at: z.string(),
  finished_at: z.string().nullable(),
  targets: z
    .array(z.object({ channel: z.string(), name: z.string(), run: deliveryRunSchema }))
    .describe('How it went for each target, by channel and name')
});
export type LiveRun = z.infer<typeof liveRunSchema>;

const settings = {
  name: z.string().trim().min(1).max(100),
  when_unmatched: whenUnmatchedSchema.default('remove'),
  recurrence: recurringRecurrenceSchema,
  run_unchanged: z
    .boolean()
    .default(false)
    .describe('Also sends to a target when nothing changed since its last delivery')
};

export const liveDeliverySchema = z.object({
  id: z.string(),
  name: z.string(),
  selection: savedLiveSelectionSchema
    .nullable()
    .describe('Null sends everything the channel of each target publishes'),
  criteria: z
    .object({
      record_filter: recordFilterSchema.nullable().describe('Null when its saved view is gone'),
      view: z.string().nullable().describe('The name of the saved view that is followed')
    })
    .nullable()
    .describe('What it searches for now; null when it sends everything'),
  when_unmatched: whenUnmatchedSchema,
  recurrence: recurringRecurrenceSchema,
  run_unchanged: z.boolean(),
  targets: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      channel: z.string(),
      channel_label: z.string(),
      locale: z.string(),
      enabled: z.boolean()
    })
  ),
  owner: z
    .object({ id: z.string(), name: z.string() })
    .describe('The criteria are searched as this user'),
  paused: z.boolean(),
  pause_reason: z
    .enum(['owner_access', 'no_targets'])
    .nullable()
    .describe('Set when it was paused by itself'),
  next_run_at: z.string().nullable().describe('Null while paused'),
  latest_run: liveRunSchema.nullable()
});
export type LiveDelivery = z.infer<typeof liveDeliverySchema>;

export const livePreviewSchema = z.object({
  target_id: z.string(),
  matched: z.number().int().nullable().describe('Products of the channel that match now'),
  problem: z
    .enum(DELIVERY_CRITERIA_REASONS)
    .nullable()
    .describe('Why the criteria cannot be used for the target')
});
export type LivePreview = z.infer<typeof livePreviewSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const params = workspaceParam.extend({ id: z.string() });
const targets = z
  .array(z.string())
  .min(1)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, 'Use each target only once')
  .describe('Targets that follow live data, of any channel. Each belongs to one live delivery');
const input = { ...settings, selection: liveSelectionSchema.nullable().default(null), targets };
const path = '/workspaces/{workspace}/live-deliveries';
const publisher = access({ capability: 'schema.edit' });
/** The criteria are searched as whoever does this, so it has to be a person. */
const person = access({ capability: 'schema.edit', session: true });

/** What keeps delivery targets up to date: which products, to which targets, how often. */
export const liveDeliveriesContract = {
  liveDeliveries: {
    list: oc
      .meta(publisher)
      .route({ method: 'GET', path, description: 'Requires workspace-wide record access.' })
      .input(workspaceParam.extend({ channel: z.string().optional() }))
      .output(z.array(liveDeliverySchema)),
    get: oc
      .meta(publisher)
      .route({ method: 'GET', path: `${path}/{id}` })
      .input(params)
      .output(liveDeliverySchema),
    create: oc
      .meta(person)
      .route({ method: 'POST', path, successStatus: 201 })
      .input(workspaceParam.extend(input))
      .output(liveDeliverySchema),
    update: oc
      .meta(person)
      .route({
        method: 'PUT',
        path: `${path}/{id}`,
        description: 'Replaces all of its settings, for later runs. The caller becomes the owner.'
      })
      .input(params.extend(input))
      .output(liveDeliverySchema),
    delete: oc
      .meta(publisher)
      .route({
        method: 'DELETE',
        path: `${path}/{id}`,
        description: 'Its targets keep what they hold, and are then only delivered by hand.'
      })
      .input(params)
      .output(z.object({ ok: z.boolean() })),
    pause: oc
      .meta(publisher)
      .route({ method: 'POST', path: `${path}/{id}/pause` })
      .input(params)
      .output(liveDeliverySchema),
    resume: oc
      .meta(person)
      .route({
        method: 'POST',
        path: `${path}/{id}/resume`,
        description:
          'Continues with the next occurrence. When it was paused as its owner lost access, the caller becomes the owner.'
      })
      .input(params)
      .output(liveDeliverySchema),
    run: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/{id}/run`,
        successStatus: 202,
        description: 'Runs it now, also while it is paused.'
      })
      .input(params)
      .output(liveDeliverySchema),
    runs: oc
      .meta(publisher)
      .route({ method: 'GET', path: `${path}/{id}/runs`, description: 'Newest first' })
      .input(
        params.extend({
          limit: z.coerce.number().int().min(1).max(100).default(20),
          offset: z.coerce.number().int().nonnegative().default(0)
        })
      )
      .output(z.object({ items: z.array(liveRunSchema), total: z.number().int() })),
    preview: oc
      .meta(person)
      .route({
        method: 'POST',
        path: `${path}/preview`,
        description: 'How many products the criteria match now for each target. Saves nothing.'
      })
      .input(workspaceParam.extend({ selection: liveSelectionSchema, targets }))
      .output(z.array(livePreviewSchema))
  }
};

import { z } from 'zod';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { recurringRecurrenceSchema } from './recurringContract';

/** The job that keeps a delivery target up to date. */
export const LIVE_DELIVERY_JOB_TYPE = 'live-delivery.run';

const selectionFields = z.object({
  entity_type_id: z.string(),
  record_filter: recordFilterInputSchema
    .optional()
    .describe(
      'Completeness and readiness are always those of the channel and locale of the target, and readiness can only ask for ready records, among conditions that must all hold'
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
    'What happens to a product the target holds that no longer matches: it is taken off as an archived one is, or left there without further updates. Formats that replace the whole file drop it either way'
  );
export type WhenUnmatched = z.infer<typeof whenUnmatchedSchema>;

/** Why a run started nothing, or came to nothing as a whole. */
export const LIVE_RUN_REASONS = ['owner_access', 'no_targets', 'disabled', 'error'] as const;
export type LiveRunReason = (typeof LIVE_RUN_REASONS)[number];
export type LiveRunStatus = 'running' | 'sent' | 'partial' | 'skipped' | 'failed';

/** How a target that follows live data is kept up to date by itself. */
export const liveSettingsSchema = z.object({
  recurrence: recurringRecurrenceSchema,
  full_recurrence: recurringRecurrenceSchema
    .nullable()
    .default(null)
    .describe(
      'When a target that is sent only changes is sent everything as well, also when nothing changed. Null for never; refused for other targets'
    ),
  selection: liveSelectionSchema
    .nullable()
    .default(null)
    .describe('Null sends everything the channel publishes'),
  when_unmatched: whenUnmatchedSchema.default('remove'),
  run_unchanged: z
    .boolean()
    .default(false)
    .describe(
      'Also sends when nothing changed since the last delivery. Has no effect on a target that is sent only changes'
    )
});
export type LiveSettingsInput = z.input<typeof liveSettingsSchema>;

export const liveStateSchema = z.object({
  recurrence: recurringRecurrenceSchema,
  paused: z.boolean(),
  pause_reason: z
    .enum(['owner_access'])
    .nullable()
    .describe('Set when it was paused by itself, as its owner may no longer publish'),
  next_run_at: z.string().nullable().describe('Null while paused'),
  full_recurrence: recurringRecurrenceSchema
    .nullable()
    .describe('When a target that is sent only changes is sent everything as well; null for never'),
  next_full_run_at: z
    .string()
    .nullable()
    .describe('When it is sent everything next; null while paused, or without such a schedule'),
  settings: z
    .object({
      selection: savedLiveSelectionSchema
        .nullable()
        .describe('Null sends everything the channel publishes'),
      criteria: z
        .object({
          record_filter: recordFilterSchema.nullable().describe('Null when its saved view is gone'),
          view: z.string().nullable().describe('The name of the saved view that is followed')
        })
        .nullable()
        .describe('What it searches for now; null when it sends everything'),
      when_unmatched: whenUnmatchedSchema,
      run_unchanged: z.boolean(),
      owner: z
        .object({ id: z.string(), name: z.string() })
        .describe('The criteria are searched as this user')
    })
    .nullable()
    .describe('Null for callers who may not publish')
});
export type LiveState = z.infer<typeof liveStateSchema>;

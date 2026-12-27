import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { entitySearchFilterSchema } from './entitiesContract';
import { recordFilterInputSchema } from './recordFilter';
import { FORMS_MESSAGE, formsAgree, inNewForm } from './recordFilterConversion';
import { transferRunSchema } from './transfersContract';
import { scopeSchema, unscoped } from './valuesContract';

/** The job types of bulk actions and of undoing one; both are followed on the Jobs page. */
export const BULK_APPLY_JOB_TYPE = 'bulk.apply';
export const BULK_UNDO_JOB_TYPE = 'bulk.undo';
/** Approves or rejects what a bulk action or import proposed. */
export const BULK_DECIDE_JOB_TYPE = 'bulk.decide';

/** The most records one action is run on, not counting what is below them. */
export const BULK_ACTION_MAX_RECORDS = 20_000;
/** The most selected records a preview looks at. */
export const BULK_ACTION_PREVIEW_RECORDS = 500;

/**
 * The records an action runs on: those named, or those a search of the record list matches.
 * Everything below a selected record is selected with it.
 */
export const bulkSelectionSchema = z
  .object({
    entity_type_id: z.string(),
    ids: z.array(z.string()).min(1).max(BULK_ACTION_MAX_RECORDS).optional(),
    record_filter: recordFilterInputSchema.optional(),
    filter: entitySearchFilterSchema.optional().meta({ deprecated: true })
  })
  .refine(
    ({ ids, record_filter, filter }) =>
      [ids, record_filter ?? filter].filter(given => given !== undefined).length === 1,
    { message: 'Give one of ids, record_filter or filter' }
  )
  .refine(formsAgree(), { message: FORMS_MESSAGE })
  .transform(inNewForm);

const target = {
  attribute_id: z.string(),
  locale: scopeSchema.default(unscoped),
  catalog: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value: z.unknown().describe('The value, as the value API takes it')
};

export const bulkActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('set'),
    ...target,
    include_overrides: z
      .boolean()
      .default(false)
      .describe('Also sets the value on every variant below, for an attribute they may override')
  }),
  z
    .object({ type: z.literal('fill_empty'), ...target })
    .describe('Sets the value where no value shows at the locale and channel'),
  z.object({
    type: z.literal('find_replace'),
    attribute_ids: z.array(z.string()).min(1).max(100).describe('Text and rich text attributes'),
    locales: z
      .array(scopeSchema)
      .min(1)
      .optional()
      .describe('The locales of localizable attributes; all when left out'),
    catalogs: z
      .array(scopeSchema)
      .min(1)
      .optional()
      .describe(
        `For channel-specific attributes, also match the values of these catalogs. Omit both this and channels to include every catalog, channel and shared value.`
      ),
    channels: z
      .array(scopeSchema)
      .min(1)
      .optional()
      .describe(
        `For channel-specific attributes, match these channel codes and use '${unscoped}' to include shared values. Omit both this and catalogs to include every catalog, channel and shared value.`
      ),
    find: z.string().min(1),
    replace: z.string(),
    match_case: z.boolean().default(false),
    whole_value: z.boolean().default(false)
  })
]);

export const BULK_SKIP_REASONS = [
  'owned_upstream',
  'not_in_family',
  'other_level',
  'overridden',
  'axis',
  'forbidden',
  'has_value',
  'unchanged',
  'changed_since',
  'missing',
  'must_propose'
] as const;
export const bulkSkipReasonSchema = z.enum(BULK_SKIP_REASONS);
export type BulkSkipReason = z.infer<typeof bulkSkipReasonSchema>;

const grantSchema = z.object({
  capabilities: z.array(z.string()),
  scope: z
    .object({
      catalogs: z.array(z.string()).optional(),
      locales: z.array(z.string()).optional(),
      attributeGroups: z.array(z.string()).optional()
    })
    .optional()
});

/** What a bulk action does, so that it can be named in the reader's language. */
export const bulkLabelSchema = z.object({
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('replace'), find: z.string(), replace: z.string() }),
    z.object({ type: z.enum(['set', 'fill_empty']), attribute: z.string() }),
    z.object({ type: z.literal('ai_classify') }),
    z.object({ type: z.literal('ai_extract') }),
    z.object({ type: z.literal('ai_tag_assets') }),
    z.object({ type: z.literal('ai_generate_content') }),
    z.object({ type: z.enum(['approve_run', 'reject_run']), run: z.string() })
  ]),
  records: z.number().int(),
  /** Whether it is the undoing of that action */
  undo: z.boolean().optional()
});

export type BulkLabel = z.infer<typeof bulkLabelSchema>;

/** What every run followed as a bulk action keeps in its payload. */
export const bulkRunPayloadShape = {
  /** What the run is called on the Jobs page */
  label: z.string(),
  labelParts: bulkLabelSchema.optional(),
  reach: z.array(grantSchema).nullable().default(null),
  token_grant: grantSchema.nullable().default(null),
  token_id: z.string().nullable().default(null)
};

export const bulkApplyPayloadSchema = z.object({
  /** The selected records as they were when the action was started */
  ids: z.array(z.string()),
  action: bulkActionSchema,
  ...bulkRunPayloadShape
});

export const bulkUndoPayloadSchema = z.object({
  /** The run whose changes are undone */
  of: z.string(),
  ...bulkRunPayloadShape
});

export const bulkDecidePayloadSchema = z.object({
  /** The run whose proposals are decided; null for those of a rule */
  of: z.string().nullable(),
  /** Its requests that waited for the approver when they decided */
  ids: z.array(z.string()),
  decision: z.enum(['approve', 'reject']),
  comment: z.string().nullable().default(null),
  /** Who proposed them, and what they called it; the run itself is kept for less long */
  author: z.string().nullable(),
  run_title: z.string(),
  source: z.string().default('ui'),
  ...bulkRunPayloadShape
});

const address = {
  entity_id: z.string(),
  title: z.string().describe('The title of the record'),
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema
};

const bulkChangeRowSchema = z.object({
  ...address,
  before: z.unknown().describe('null when there was no value'),
  after: z.unknown().describe('null when the value was removed')
});

const bulkSampleSchema = bulkChangeRowSchema.extend({
  proposed: z.boolean().describe('The value is proposed for review, not written')
});

const bulkSkipRowSchema = z.object({
  entity_id: z.string(),
  title: z.string(),
  attribute_id: z.string().nullable(),
  reason: z.union([bulkSkipReasonSchema, z.literal('invalid')]),
  message: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const runParams = workspaceParam.extend({ id: z.string() });
const actionInput = workspaceParam.extend({
  selection: bulkSelectionSchema,
  action: bulkActionSchema
});

/** One change to many records, run as a job that can be reviewed and undone. */
export const bulkActionsContract = {
  bulkActions: {
    preview: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/bulk-actions/preview',
        description: 'Reports what the action would change and skip, without saving anything'
      })
      .input(actionInput)
      .output(
        z.object({
          selected: z.number().int().describe('Selected records, not counting what is below'),
          examined: z
            .number()
            .int()
            .describe(
              `How many of them the counts cover. A preview looks at no more than about ${BULK_ACTION_PREVIEW_RECORDS} records, variants included`
            ),
          records: z
            .number()
            .int()
            .describe('Records, variants included, that would change or get proposals'),
          values: z.number().int().describe('Values that would change'),
          proposed_records: z
            .number()
            .int()
            .describe('Records a change request would be made for, as the change policy requires'),
          proposed_values: z
            .number()
            .int()
            .describe('Values that would be proposed for review instead of changed'),
          failed: z.number().int().describe('Records whose new values would be refused'),
          skipped: z.partialRecord(bulkSkipReasonSchema, z.number().int()),
          samples: z.array(bulkSampleSchema),
          skip_samples: z.array(bulkSkipRowSchema)
        })
      ),
    start: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/bulk-actions' })
      .input(actionInput)
      .output(transferRunSchema),
    changes: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/bulk-actions/{id}/changes',
        description: 'The values a bulk action, or an undo of one, changed'
      })
      .input(
        runParams.extend({
          after: z.string().optional().describe('The `next` of the previous page'),
          limit: z.coerce.number().int().min(1).max(200).default(50)
        })
      )
      .output(
        z.object({
          items: z.array(bulkChangeRowSchema),
          next: z.string().nullable()
        })
      ),
    undo: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/bulk-actions/{id}/undo',
        description:
          'Starts a job that puts back every value the action changed and that has not been ' +
          'changed since, and withdraws what it proposed that still waits for approval'
      })
      .input(runParams)
      .output(transferRunSchema)
  }
};

export type BulkSelection = z.infer<typeof bulkSelectionSchema>;
export type BulkSelectionInput = z.input<typeof bulkSelectionSchema>;
export type BulkAction = z.infer<typeof bulkActionSchema>;
export type BulkActionInput = z.input<typeof bulkActionSchema>;
export type BulkChangeRow = z.infer<typeof bulkChangeRowSchema>;
export type BulkSampleRow = z.infer<typeof bulkSampleSchema>;
export type BulkDecidePayload = z.infer<typeof bulkDecidePayloadSchema>;
export type BulkSkipRow = z.infer<typeof bulkSkipRowSchema>;
export type BulkApplyPayload = z.infer<typeof bulkApplyPayloadSchema>;
export type BulkUndoPayload = z.infer<typeof bulkUndoPayloadSchema>;

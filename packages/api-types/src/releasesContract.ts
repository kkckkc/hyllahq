import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { BULK_ACTION_MAX_RECORDS } from './bulkActionsContract';
import { deliveryFormatSchema, deliveryRejectionSchema } from './deliveriesContract';
import { entitySearchFilterSchema } from './entitiesContract';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { FORMS_MESSAGE, formsAgree, inNewReleaseForm } from './recordFilterConversion';
import { readinessIssueSchema } from './readinessContract';

export const RELEASE_JOB_TYPE = 'release.capture';

const criteriaDescription =
  "Completeness and readiness are always those of the release's own channel and locale, and " +
  'readiness can only ask for ready records, among conditions that must all hold. They are ' +
  'checked again when the job runs';

const releaseSelectionFields = z.object({
  entity_type_id: z.string(),
  ids: z.array(z.string()).min(1).max(BULK_ACTION_MAX_RECORDS).optional(),
  record_filter: recordFilterInputSchema.optional().describe(criteriaDescription),
  filter: entitySearchFilterSchema
    .optional()
    .describe(`Criteria from before record_filter. ${criteriaDescription}`)
    .meta({ deprecated: true }),
  view_id: z
    .string()
    .optional()
    .describe(
      'A saved view to take the criteria from as it is when the job runs. Not for API tokens'
    ),
  ready: z
    .boolean()
    .default(false)
    .describe(
      "With criteria: leaves out products with blocking issues in the release's channel and locale. A release with publication options always does"
    )
});

/** What a release holds: the records named, or those that criteria match when its job runs. */
export const releaseSelectionSchema = releaseSelectionFields
  .refine(
    ({ ids, record_filter, filter, view_id }) =>
      [ids, record_filter ?? filter, view_id].filter(one => one !== undefined).length === 1,
    { message: 'Give one of ids, record_filter, filter or view_id' }
  )
  .refine(({ ids, ready }) => ids === undefined || !ready, {
    message: 'ready needs criteria, not ids'
  })
  .refine(formsAgree(inNewReleaseForm), { message: FORMS_MESSAGE })
  .transform(inNewReleaseForm);
export type ReleaseSelectionInput = z.input<typeof releaseSelectionSchema>;
export type ReleaseSelection = Omit<z.infer<typeof releaseSelectionSchema>, 'ready'> & {
  ready?: boolean;
};

/** A selection as it is returned, with its criteria in both forms where the old one has words. */
export const savedReleaseSelectionSchema = releaseSelectionFields.extend({
  record_filter: recordFilterSchema.optional()
});

/** Why the criteria of a release cannot be used. */
export const releaseCriteriaErrors = [
  'view_unavailable',
  'broken_criteria',
  'not_scored',
  'not_ready',
  'no_matches',
  'too_many_matches'
] as const;
export type ReleaseCriteriaErrorCode = (typeof releaseCriteriaErrors)[number];

export const releaseCriteriaSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('selection'),
    entity_type_id: z.string(),
    total: z.number().int(),
    ids: z.array(z.string()).describe('A page of the records it was made from'),
    titles: z.record(z.string(), z.string().nullable())
  }),
  z.object({
    kind: z.literal('search'),
    entity_type_id: z.string(),
    record_filter: recordFilterSchema
      .nullable()
      .describe('The criteria; null when they are those of a saved view that is gone'),
    filter: entitySearchFilterSchema
      .nullable()
      .optional()
      .describe('The criteria in the old form; left out when it cannot say the same')
      .meta({ deprecated: true }),
    ready: z.boolean(),
    view: z
      .object({ id: z.string(), name: z.string().nullable() })
      .nullable()
      .describe('The saved view the criteria are taken from'),
    frozen: z.boolean().describe('Whether the records are settled, so nothing changes them'),
    counts: z
      .object({
        matched: z.number().int(),
        ineligible: z.number().int(),
        not_ready: z.number().int()
      })
      .nullable()
      .describe('Products, as last resolved; null before that')
  })
]);
export type ReleaseCriteria = z.infer<typeof releaseCriteriaSchema>;

export const publicationTimingSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('now') }),
  z.object({ mode: z.literal('scheduled'), at: z.iso.datetime({ offset: true }) }),
  z.object({ mode: z.literal('after_reviews') })
]);

/** The options of a release. The defaults also hold for releases from before there was a choice. */
export const publicationOptionFields = z.object({
  timing: publicationTimingSchema,
  targets: z.array(z.string()).min(1).max(100),
  exclusions: z.array(z.string()).max(20000).default([]),
  action: z
    .enum(['send', 'remove'])
    .default('send')
    .describe('Whether the products are sent to the targets or taken off them'),
  send: z
    .enum(['everything', 'changes'])
    .default('everything')
    .describe(
      'Everything in the release, or only the products of which a target would receive something else than it holds. A target that gets complete files always gets a complete file'
    ),
  first_release: z
    .enum(['selection', 'everything'])
    .default('selection')
    .describe(
      'What a target that holds nothing yet is sent: the products of the release, or everything the channel publishes'
    )
});

export const publicationOptionsSchema = publicationOptionFields.refine(
  ({ action, timing }) => action === 'send' || timing.mode !== 'after_reviews',
  { message: 'Products can be taken off now or at a set time, not after reviews' }
);
export type PublicationOptions = z.infer<typeof publicationOptionsSchema>;

export const releasePolicySchema = z
  .object({
    role_id: z.string(),
    above_products: z.number().int().nonnegative().nullable()
  })
  .nullable();
export type ReleasePolicy = z.infer<typeof releasePolicySchema>;

export const publicationStateSchema = z.enum([
  'checking',
  'checked',
  'confirming',
  'waiting_reviews',
  'waiting_approval',
  'scheduled',
  'publishing',
  'published',
  'partial',
  'blocked',
  'failed',
  'cancelled'
]);

export const publicationTargetSchema = z.object({
  id: z.string(),
  name: z.string(),
  destination: z.string(),
  format: deliveryFormatSchema,
  records: z.number(),
  status: z
    .enum(['pending', 'skipped', 'unchanged', 'queued', 'succeeded', 'failed'])
    .describe('unchanged: the target already holds everything as it would be sent'),
  run_id: z.string().nullable(),
  complete: z
    .boolean()
    .nullable()
    .describe('It gets a complete file, with what it holds besides the release'),
  first: z.boolean().nullable().describe('It holds nothing yet'),
  unchanged: z
    .number()
    .int()
    .nullable()
    .describe('Records of the release that the target already holds as they are'),
  removed: z.number().int().nullable().describe('Records the release takes off the target'),
  held_after: z
    .number()
    .int()
    .nullable()
    .describe('Records the target holds once the release is sent'),
  problem: z
    .enum(['schema_unavailable', 'missing_sources'])
    .nullable()
    .describe(
      'Why nothing could be checked for the target. schema_unavailable: Amazon could not be asked what a product type takes. missing_sources: attributes that its format requires have no source'
    ),
  missing_sources: z
    .array(z.string())
    .describe('The attributes without a source, when that is the problem')
});
export type PublicationTarget = z.infer<typeof publicationTargetSchema>;

export const releaseCountsSchema = z.object({
  selected: z.number().int().describe('Products the release was made for'),
  in_assortment: z
    .number()
    .int()
    .describe('Of those, the ones that the catalog and the conditions of the channel let in'),
  excluded: z.number().int().describe('Of those, the ones that were left out by hand'),
  blocked: z
    .number()
    .int()
    .describe('Of the rest, the ones that are held back from one or more targets'),
  sendable: z.number().int().describe('Of the rest, the ones that one or more targets can be sent')
});
export type ReleaseCounts = z.infer<typeof releaseCountsSchema>;

export const publicationSchema = z.object({
  state: publicationStateSchema,
  entity_type_id: z.string(),
  revision: z.number().int(),
  options: publicationOptionFields,
  targets: z.array(publicationTargetSchema),
  approval_role: z.string().nullable(),
  approval_label: z.string().nullable(),
  approved_by: z.string().nullable(),
  approved_name: z.string().nullable(),
  approved_at: z.iso.datetime().nullable(),
  published_at: z.iso.datetime().nullable(),
  previous_release_id: z.string().nullable(),
  pending_reviews: z.number().int(),
  counts: releaseCountsSchema
    .nullable()
    .describe(
      'How far its products come in the channel; null before the check, and for rollbacks and removals'
    ),
  error: z.string().nullable()
});
export type Publication = z.infer<typeof publicationSchema>;

export const publicationIssueSchema = z.object({
  product_id: z.string(),
  entity_id: z.string(),
  target_id: z.string().nullable(),
  reason: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ineligible') }),
    z
      .object({ kind: z.literal('outside_catalog') })
      .describe('The product is not in the catalog of the channel'),
    z
      .object({ kind: z.literal('outside_conditions') })
      .describe('The product does not meet the conditions of the channel'),
    z.object({ kind: z.literal('excluded') }),
    z.object({ kind: z.literal('readiness'), issue: readinessIssueSchema }),
    z.object({ kind: z.literal('validation'), rejection: deliveryRejectionSchema })
  ])
});
export type PublicationIssue = z.infer<typeof publicationIssueSchema>;

export const rollbackSelectionSchema = z.object({
  target_ids: z.array(z.string()).min(1).max(100).optional(),
  product_ids: z.array(z.string()).min(1).max(20000).optional()
});
export type RollbackSelection = z.infer<typeof rollbackSelectionSchema>;

export const rollbackOperationSchema = z.object({
  product_id: z.string(),
  entity_id: z.string(),
  operation: z.enum(['restore', 'unpublish']),
  level: z.number().int().nullable(),
  values: z.record(z.string(), z.unknown()).nullable()
});
export type RollbackOperation = z.infer<typeof rollbackOperationSchema>;

const rollbackBlocker = z.enum([
  'history_unavailable',
  'not_tracked',
  'not_supported',
  'target_unavailable',
  'newer_delivery',
  'validation_failed',
  'unknown_product',
  'archived'
]);
export type RollbackBlocker = z.infer<typeof rollbackBlocker>;

export const rollbackTargetSchema = z.object({
  id: z.string(),
  name: z.string(),
  restores: z.number().int(),
  unpublishes: z.number().int(),
  blockers: z.number().int().describe('Products that are left as they are on the target'),
  keeps: z
    .array(z.string())
    .describe(
      'Fields, such as price and stock, that records the target holds keep as they are; those it no longer holds come back with their old ones'
    )
});
export type RollbackTarget = z.infer<typeof rollbackTargetSchema>;

/** The rows of a page, whatever the channels, and what counts for all pages. */
export const rollbackReportFields = z.object({
  fingerprint: z.string(),
  titles: z.record(z.string(), z.string().nullable()),
  blockers: z.number().int().describe('What is left out of the rollback, over all pages'),
  total: z.number().int(),
  rows: z.array(
    z.object({
      target_id: z.string().nullable(),
      product_id: z.string().nullable(),
      operation: rollbackOperationSchema.nullable(),
      blocker: rollbackBlocker.nullable().describe('Why it is left out; null for an operation')
    })
  )
});

const rollbackPreviewSchema = rollbackReportFields.extend({
  targets: z.array(rollbackTargetSchema)
});
export type RollbackPreview = z.infer<typeof rollbackPreviewSchema>;

export const releaseSchema = z.object({
  id: z.string(),
  release: z
    .object({
      id: z.string(),
      number: z.number().int(),
      parts: z.number().int().describe('For how many channels and locales it was made')
    })
    .describe(
      'The release this belongs to. One for several channels is changed as a whole, under /workspaces/{workspace}/releases'
    ),
  channel: z.string(),
  name: z.string(),
  locale: z.string(),
  status: z.enum(['queued', 'capturing', 'ready', 'failed', 'cancelled']),
  created_by: z.string(),
  created_at: z.string(),
  captured_at: z.string().nullable(),
  selected_products: z.number().int().nullable(),
  excluded_products: z.number().int().nullable(),
  records: z.number().int().nullable(),
  error: z.string().nullable(),
  published_at: z.iso.datetime().nullable(),
  rollback: z.object({ source_id: z.string(), reason: z.string() }).optional(),
  publication: publicationSchema.optional()
});
export type Release = z.infer<typeof releaseSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });
const path = '/workspaces/{workspace}/channels/{channel}/releases';
const releaseParams = channelParams.extend({ id: z.string() });
const workspaceParams = z.object({ workspace: z.string() });
const policyPath = '/workspaces/{workspace}/release-policy';
const pagination = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0)
};
const locale = z.string().max(35).describe('The locale of the values; empty for none');

export const releasesContract = {
  releases: {
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path,
        successStatus: 202,
        description:
          'Queues a release pre-check when publication options are supplied, or captures an immutable export. Requires workspace-wide record access.'
      })
      .input(
        channelParams.extend({
          name: z.string().trim().min(1).max(100),
          locale,
          selection: releaseSelectionSchema,
          publication: publicationOptionsSchema.optional()
        })
      )
      .output(releaseSchema),
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path,
        description: 'Newest releases first. Requires workspace-wide record access.'
      })
      .input(
        channelParams.extend({
          locale: locale.optional(),
          status: z.literal('ready').optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().nonnegative().default(0)
        })
      )
      .output(z.array(releaseSchema)),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: `${path}/{id}`,
        description: 'Release metadata and capture status. Requires workspace-wide record access.'
      })
      .input(channelParams.extend({ id: z.string() }))
      .output(releaseSchema),
    current: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/current-releases',
        description:
          'For each locale the release or rollback that was published last, and the confirmed one that is to be sent next. Requires workspace-wide record access.'
      })
      .input(channelParams)
      .output(z.object({ live: z.array(releaseSchema), next: z.array(releaseSchema) })),
    previewCriteria: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: `${path}/criteria-preview`,
        description:
          'How many records the criteria match now, before eligibility and readiness, and the criteria as a release would use them. Requires workspace-wide record access.'
      })
      .input(channelParams.extend({ locale, selection: releaseSelectionSchema }))
      .output(
        z.object({
          total: z.number().int(),
          record_filter: recordFilterSchema,
          filter: entitySearchFilterSchema
            .optional()
            .describe('Left out when it cannot say the same')
            .meta({ deprecated: true })
        })
      ),
    criteria: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: `${path}/{id}/criteria`,
        description: 'What the release was made from. Requires workspace-wide record access.'
      })
      .input(releaseParams.extend(pagination))
      .output(releaseCriteriaSchema),
    check: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: `${path}/{id}/precheck`,
        description:
          'Checks the release again, with other options or records. Only for whoever created it'
      })
      .input(
        releaseParams.extend({
          revision: z.number().int(),
          options: publicationOptionsSchema,
          selection: releaseSelectionSchema
            .optional()
            .describe('Other records of the same type; unchanged when left out')
        })
      )
      .output(releaseSchema),
    issues: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: `${path}/{id}/precheck` })
      .input(releaseParams.extend(pagination))
      .output(
        z.object({
          revision: z.number(),
          total: z.number(),
          issues: z.array(publicationIssueSchema),
          titles: z.record(z.string(), z.string().nullable())
        })
      ),
    confirm: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: `${path}/{id}/confirm` })
      .input(releaseParams.extend({ revision: z.number().int() }))
      .output(releaseSchema),
    approve: oc
      .meta(access({ capability: 'data.approve', session: true }))
      .route({ method: 'POST', path: `${path}/{id}/approve` })
      .input(releaseParams.extend({ revision: z.number().int() }))
      .output(releaseSchema),
    cancel: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: `${path}/{id}/cancel` })
      .input(releaseParams.extend({ revision: z.number().int() }))
      .output(releaseSchema),
    compare: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: `${path}/{id}/comparison` })
      .input(releaseParams.extend(pagination))
      .output(
        z.object({
          previous_release_id: z.string().nullable(),
          total: z.number(),
          rows: z.array(
            z.object({
              entity_id: z.string(),
              kind: z.enum(['added', 'removed', 'changed']),
              before: z.record(z.string(), z.unknown()).nullable(),
              after: z.record(z.string(), z.unknown()).nullable()
            })
          )
        })
      ),
    rollback: {
      preview: oc
        .meta(access({ capability: 'schema.edit' }))
        .route({
          method: 'POST',
          path: `${path}/{id}/rollback/preview`,
          description:
            'For one channel release. All channels of a release are rolled back together under /workspaces/{workspace}/releases'
        })
        .input(releaseParams.extend({ selection: rollbackSelectionSchema, ...pagination }))
        .output(rollbackPreviewSchema),
      create: oc
        .meta(access({ capability: 'schema.edit' }))
        .route({ method: 'POST', path: `${path}/{id}/rollback`, successStatus: 202 })
        .input(
          releaseParams.extend({
            selection: rollbackSelectionSchema,
            fingerprint: z.string().length(64),
            request_key: z.uuid(),
            reason: z.string().trim().min(1).max(1000)
          })
        )
        .output(releaseSchema),
      details: oc
        .meta(access({ capability: 'data.view' }))
        .route({ method: 'GET', path: `${path}/{id}/rollback` })
        .input(releaseParams.extend(pagination))
        .output(rollbackPreviewSchema),
      watch: oc
        .meta(access({ capability: 'data.view', session: true }))
        .route({ method: 'GET', path: `${path}/channel-watch/subscription` })
        .input(channelParams)
        .output(z.object({ watching: z.boolean() })),
      setWatch: oc
        .meta(access({ capability: 'data.view', session: true }))
        .route({ method: 'PUT', path: `${path}/channel-watch/subscription` })
        .input(channelParams.extend({ watching: z.boolean() }))
        .output(z.object({ watching: z.boolean() }))
    },
    policy: {
      get: oc
        .meta(access({ capability: 'members.manage' }))
        .route({ method: 'GET', path: policyPath })
        .input(workspaceParams)
        .output(releasePolicySchema),
      set: oc
        .meta(access({ capability: 'members.manage' }))
        .route({ method: 'PUT', path: policyPath })
        .input(workspaceParams.extend({ policy: releasePolicySchema }))
        .output(releasePolicySchema)
    }
  }
};

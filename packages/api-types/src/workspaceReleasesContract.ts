import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { livePreviewSchema } from './deliveriesContract';
import {
  publicationIssueSchema,
  publicationOptionFields,
  publicationOptionsSchema,
  publicationStateSchema,
  releaseCriteriaErrors,
  releaseCriteriaSchema,
  releaseSchema,
  releaseSelectionSchema,
  rollbackReportFields,
  rollbackSelectionSchema,
  rollbackTargetSchema
} from './releasesContract';

export const workspaceReleaseSchema = z.object({
  id: z.string(),
  number: z.number().int().describe('Counts within the workspace; shown as r1, r2, …'),
  name: z.string(),
  created_by: z.string(),
  created_by_name: z.string().nullable().describe('Null when the user is gone'),
  created_at: z.string(),
  revision: z.number().int(),
  state: publicationStateSchema
    .nullable()
    .describe(
      'Of all its channels together; partial when some targets or channels were not sent it. Null for a snapshot without a delivery plan'
    ),
  entity_type_id: z.string().nullable(),
  options: publicationOptionFields.nullable().describe('With the targets of all its channels'),
  products: z
    .number()
    .int()
    .nullable()
    .describe('Different products it was made for, as last resolved'),
  blocked_products: z
    .number()
    .int()
    .describe(
      'Different products that are held back from one or more of its channels or targets, apart from channels whose assortment they are not in'
    ),
  changed_products: z
    .number()
    .int()
    .nullable()
    .describe(
      'Different products of which some target gets something else than it held; null when that was not recorded'
    ),
  approval_role: z.string().nullable(),
  approval_label: z.string().nullable(),
  approved_by: z.string().nullable(),
  approved_name: z.string().nullable(),
  approved_at: z.iso.datetime().nullable(),
  published_at: z.iso.datetime().nullable().describe('When the first target was sent it'),
  rollback: z.boolean(),
  rollback_of: z
    .object({
      id: z.string(),
      number: z.number().int(),
      reason: z.string()
    })
    .nullable()
    .describe('The release that a rollback undoes, and why'),
  rolled_back_by: z
    .object({ id: z.string(), number: z.number().int() })
    .nullable()
    .describe('The latest rollback that was sent and undoes it, or some of it'),
  channels: z
    .array(releaseSchema)
    .describe('What it holds for each channel and locale, all frozen at the same moment')
});
export type WorkspaceRelease = z.infer<typeof workspaceReleaseSchema>;

export const workspaceReleaseIssueSchema = publicationIssueSchema.extend({
  channel: z.string(),
  locale: z.string()
});
export type WorkspaceReleaseIssue = z.infer<typeof workspaceReleaseIssueSchema>;

export const releaseIssueKindSchema = z
  .enum(['blocking', 'outside', 'other', 'refused'])
  .describe(
    'blocking holds the product back; outside are products that the catalog or the conditions of the channel leave out; other are warnings, and products left out by hand; refused is what the receivers refused or disapproved after the release was sent, which is only given when asked for'
  );
export type ReleaseIssueKind = z.infer<typeof releaseIssueKindSchema>;

export const releaseChangeSchema = z.object({
  target_id: z.string(),
  target: z.string().describe('The name of the target'),
  channel: z.string(),
  locale: z.string(),
  entity_id: z.string(),
  kind: z.enum(['added', 'changed', 'removed']),
  fields: z
    .array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() }))
    .describe(
      'What differs in a changed record, without price and stock that updates of their own send. Empty when only the form it is sent in differs'
    )
});
export type ReleaseChange = z.infer<typeof releaseChangeSchema>;

const titles = z.record(z.string(), z.string().nullable());

export const releaseForecastSchema = z.object({
  products: z.number().int().describe('Different products that some channel would be sent'),
  blocked: z
    .number()
    .int()
    .describe(
      'Different products that some channel would hold back, apart from those not in its assortment'
    ),
  approval: z
    .object({ label: z.string() })
    .nullable()
    .describe('The role that would have to sign it off, by the policy of the workspace'),
  places: z.array(
    z.object({
      channel: z.string(),
      locale: z.string(),
      matched: z.number().int().nullable().describe('Null when the criteria cannot be used there'),
      blocked: z.number().int(),
      outside: z.number().int().describe('Products that are not in the assortment of the channel'),
      problem: z
        .enum(releaseCriteriaErrors)
        .nullable()
        .describe('Why the criteria cannot be used there')
    })
  ),
  total: z.number().int().describe('Products held back, counted once for each channel and locale'),
  issues: z
    .array(workspaceReleaseIssueSchema)
    .describe('Why the products of this page are held back'),
  titles
});
export type ReleaseForecast = z.infer<typeof releaseForecastSchema>;

export const releaseRollbackSchema = rollbackReportFields.extend({
  approval: z
    .object({ label: z.string() })
    .nullable()
    .describe('The role that has to sign it off, by the policy of the workspace'),
  channels: z.array(
    z.object({
      channel: z.string(),
      locale: z.string(),
      targets: z.array(rollbackTargetSchema)
    })
  )
});
export type ReleaseRollback = z.infer<typeof releaseRollbackSchema>;

export const releaseGroupSchema = z
  .enum(['upcoming', 'published', 'rolled_back'])
  .describe(
    'upcoming is still to be sent, or on its way; published was sent, also when only in part; rolled_back was sent and then undone, at least in part'
  );
export type ReleaseGroup = z.infer<typeof releaseGroupSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const params = workspaceParam.extend({ id: z.string() });
const revised = params.extend({ revision: z.number().int() });
const page = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0)
};
const path = '/workspaces/{workspace}/releases';
const listed = {
  channel: z.string().optional().describe('Only those that include the channel'),
  target: z.string().optional().describe('Only those for the delivery target'),
  q: z.string().trim().max(100).optional().describe('Part of the name, or the number such as r12'),
  since: z.iso.datetime().optional().describe('Only those made since then')
};
const reader = access({ capability: 'data.view' });
const publisher = access({ capability: 'schema.edit' });

/** Releases to any of the channels of a workspace. All of it requires workspace-wide record access. */
export const workspaceReleasesContract = {
  workspaceReleases: {
    create: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path,
        successStatus: 202,
        description:
          'Queues a pre-check of a release. Its channels and locales are those of the targets. Completeness and readiness are asked for each channel and locale by itself.'
      })
      .input(
        workspaceParam
          .extend({
            name: z.string().trim().min(1).max(100),
            options: publicationOptionsSchema,
            selection: releaseSelectionSchema.optional(),
            copy_of: z
              .string()
              .optional()
              .describe('A release to take the products or criteria from, instead of a selection')
          })
          .refine(
            ({ selection, copy_of }) => (selection === undefined) !== (copy_of === undefined),
            {
              message: 'Give one of selection or copy_of'
            }
          )
      )
      .output(workspaceReleaseSchema),
    list: oc
      .meta(reader)
      .route({ method: 'GET', path, description: 'Newest first' })
      .input(
        workspaceParam.extend({
          ...listed,
          group: releaseGroupSchema.optional(),
          ...page
        })
      )
      .output(z.array(workspaceReleaseSchema)),
    counts: oc
      .meta(reader)
      .route({
        method: 'GET',
        path: `${path}/counts`,
        description:
          'How many releases there are in each group. Those that ended without anything sent are only in all.'
      })
      .input(workspaceParam.extend(listed))
      .output(
        z.object({
          all: z.number().int(),
          upcoming: z.number().int(),
          published: z.number().int(),
          rolled_back: z.number().int()
        })
      ),
    get: oc
      .meta(reader)
      .route({ method: 'GET', path: `${path}/{id}` })
      .input(params)
      .output(workspaceReleaseSchema),
    criteria: oc
      .meta(reader)
      .route({
        method: 'GET',
        path: `${path}/{id}/criteria`,
        description:
          'What the release was made from. Counts are those of each channel and locale, and the place of completeness and readiness is that of the first.'
      })
      .input(params.extend(page))
      .output(
        z.object({
          criteria: releaseCriteriaSchema,
          channels: z.array(
            z.object({
              channel: z.string(),
              locale: z.string(),
              matched: z.number().int(),
              ineligible: z.number().int(),
              not_ready: z.number().int()
            })
          )
        })
      ),
    issues: oc
      .meta(reader)
      .route({
        method: 'GET',
        path: `${path}/{id}/precheck`,
        description: 'What is left out of the channels, and why'
      })
      .input(params.extend({ kind: releaseIssueKindSchema.optional(), ...page }))
      .output(
        z.object({
          revision: z.number().int(),
          total: z.number().int(),
          issues: z.array(workspaceReleaseIssueSchema),
          titles
        })
      ),
    changes: oc
      .meta(reader)
      .route({
        method: 'GET',
        path: `${path}/{id}/changes`,
        description:
          'What each target gets that it did not hold before, by product. Compared when the release was last checked or frozen, so later deliveries do not change it.'
      })
      .input(
        params.extend({
          kind: releaseChangeSchema.shape.kind.optional(),
          q: z
            .string()
            .trim()
            .max(100)
            .optional()
            .describe('Only products with the text in a value or an external identifier'),
          ...page
        })
      )
      .output(
        z.object({
          recorded: z
            .boolean()
            .describe('False for releases from before this was kept, snapshots and rollbacks'),
          total: z.number().int().describe('Products that the filters leave'),
          products: z.array(
            z.object({ product_id: z.string(), changes: z.array(releaseChangeSchema) })
          ),
          titles
        })
      ),
    preview: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/preview`,
        description: 'How many products the criteria match now for each target. Saves nothing.'
      })
      .input(
        workspaceParam.extend({
          selection: releaseSelectionSchema,
          targets: z.array(z.string()).min(1).max(100)
        })
      )
      .output(z.array(livePreviewSchema)),
    forecast: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/preview/blockers`,
        description:
          'What a release would hold and what would be held back, going by what is stored of readiness, which can be a little behind. The rules of the targets are only checked once the release is made. Saves nothing.'
      })
      .input(
        workspaceParam.extend({
          selection: releaseSelectionSchema,
          targets: z.array(z.string()).min(1).max(100),
          exclusions: z.array(z.string()).max(20000).default([]),
          action: publicationOptionFields.shape.action,
          ...page
        })
      )
      .output(releaseForecastSchema),
    check: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/{id}/precheck`,
        description:
          'Checks it again, with other options, targets or products. Only for whoever created it, and until it is frozen'
      })
      .input(
        revised.extend({
          options: publicationOptionsSchema,
          selection: releaseSelectionSchema
            .optional()
            .describe('Other records of the same type; unchanged when left out')
        })
      )
      .output(workspaceReleaseSchema),
    confirm: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/{id}/confirm`,
        description:
          'Freezes it for all its channels at the same moment, also when it is sent later. One that waits for reviews is frozen when they are finished.'
      })
      .input(revised)
      .output(workspaceReleaseSchema),
    approve: oc
      .meta(access({ capability: 'data.approve', session: true }))
      .route({
        method: 'POST',
        path: `${path}/{id}/approve`,
        description: 'Signs off all its channels'
      })
      .input(revised)
      .output(workspaceReleaseSchema),
    cancel: oc
      .meta(publisher)
      .route({ method: 'POST', path: `${path}/{id}/cancel` })
      .input(revised)
      .output(workspaceReleaseSchema),
    retry: oc
      .meta(publisher)
      .route({
        method: 'POST',
        path: `${path}/{id}/retry`,
        description:
          'Sends targets that failed what was frozen for them. One that was sent something else since is refused. When a target was edited, a release that was signed off has to be so again.'
      })
      .input(
        revised.extend({
          targets: z
            .array(z.string())
            .min(1)
            .max(100)
            .optional()
            .describe('Left out for all that failed and can be sent it')
        })
      )
      .output(workspaceReleaseSchema),
    rollback: {
      preview: oc
        .meta(publisher)
        .route({
          method: 'POST',
          path: `${path}/{id}/rollback/preview`,
          description:
            'What a rollback of a published release restores and unpublishes on each target, and what it leaves out and why. Without target or product IDs it is of the whole release. Saves nothing.'
        })
        .input(params.extend({ selection: rollbackSelectionSchema, ...page }))
        .output(releaseRollbackSchema),
      create: oc
        .meta(publisher)
        .route({
          method: 'POST',
          path: `${path}/{id}/rollback`,
          successStatus: 202,
          description:
            'Makes one release that undoes it on all chosen targets. What the preview tells is blocked is left out. The same request key gives the same rollback.'
        })
        .input(
          params.extend({
            selection: rollbackSelectionSchema,
            fingerprint: z.string().length(64).describe('Of the preview'),
            request_key: z.uuid(),
            reason: z.string().trim().min(1).max(1000)
          })
        )
        .output(workspaceReleaseSchema),
      details: oc
        .meta(reader)
        .route({
          method: 'GET',
          path: `${path}/{id}/rollback`,
          description: 'What a rollback restores and unpublishes'
        })
        .input(params.extend(page))
        .output(releaseRollbackSchema)
    }
  }
};

import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { livePreviewSchema } from './liveDeliveriesContract';
import {
  publicationIssueSchema,
  publicationOptionFields,
  publicationOptionsSchema,
  publicationStateSchema,
  releaseCriteriaSchema,
  releaseSchema,
  releaseSelectionSchema
} from './releasesContract';

export const workspaceReleaseSchema = z.object({
  id: z.string(),
  number: z.number().int().describe('Counts within the workspace; shown as r1, r2, …'),
  name: z.string(),
  created_by: z.string(),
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
  approval_role: z.string().nullable(),
  approval_label: z.string().nullable(),
  approved_by: z.string().nullable(),
  approved_name: z.string().nullable(),
  approved_at: z.iso.datetime().nullable(),
  published_at: z.iso.datetime().nullable().describe('When the first target was sent it'),
  rollback: z.boolean(),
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

const workspaceParam = z.object({ workspace: z.string() });
const params = workspaceParam.extend({ id: z.string() });
const revised = params.extend({ revision: z.number().int() });
const page = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0)
};
const path = '/workspaces/{workspace}/releases';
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
      .input(workspaceParam.extend(page))
      .output(z.array(workspaceReleaseSchema)),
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
      .input(params.extend(page))
      .output(
        z.object({
          revision: z.number().int(),
          total: z.number().int(),
          issues: z.array(workspaceReleaseIssueSchema),
          titles: z.record(z.string(), z.string().nullable())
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
      .output(workspaceReleaseSchema)
  }
};

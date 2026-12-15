import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { bulkSelectionSchema } from './bulkActionsContract';
import { deliveryRejectionSchema } from './deliveriesContract';
import { readinessIssueSchema } from './readinessContract';

export const RELEASE_JOB_TYPE = 'release.capture';

export const publicationTimingSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('now') }),
  z.object({ mode: z.literal('scheduled'), at: z.iso.datetime({ offset: true }) }),
  z.object({ mode: z.literal('after_reviews') })
]);

export const publicationOptionsSchema = z.object({
  timing: publicationTimingSchema,
  targets: z.array(z.string()).min(1).max(100),
  exclusions: z.array(z.string()).max(20000).default([])
});
export type PublicationOptions = z.infer<typeof publicationOptionsSchema>;

export const releasePolicySchema = z
  .object({
    role_id: z.string(),
    above_products: z.number().int().nonnegative().nullable()
  })
  .nullable();
export type ReleasePolicy = z.infer<typeof releasePolicySchema>;

const publicationStateSchema = z.enum([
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
  format: z.enum(['csv', 'json']),
  records: z.number(),
  status: z.enum(['pending', 'skipped', 'queued', 'succeeded', 'failed']),
  run_id: z.string().nullable()
});
export type PublicationTarget = z.infer<typeof publicationTargetSchema>;

export const publicationSchema = z.object({
  state: publicationStateSchema,
  entity_type_id: z.string(),
  revision: z.number().int(),
  options: publicationOptionsSchema,
  targets: z.array(publicationTargetSchema),
  approval_role: z.string().nullable(),
  approval_label: z.string().nullable(),
  approved_by: z.string().nullable(),
  approved_name: z.string().nullable(),
  approved_at: z.iso.datetime().nullable(),
  published_at: z.iso.datetime().nullable(),
  previous_release_id: z.string().nullable(),
  pending_reviews: z.number().int(),
  error: z.string().nullable()
});
export type Publication = z.infer<typeof publicationSchema>;

export const publicationIssueSchema = z.object({
  product_id: z.string(),
  entity_id: z.string(),
  target_id: z.string().nullable(),
  reason: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ineligible') }),
    z.object({ kind: z.literal('excluded') }),
    z.object({ kind: z.literal('readiness'), issue: readinessIssueSchema }),
    z.object({ kind: z.literal('validation'), rejection: deliveryRejectionSchema })
  ])
});
export type PublicationIssue = z.infer<typeof publicationIssueSchema>;

export const releaseSchema = z.object({
  id: z.string(),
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
          selection: bulkSelectionSchema,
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
    check: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: `${path}/{id}/precheck` })
      .input(
        releaseParams.extend({ revision: z.number().int(), options: publicationOptionsSchema })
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

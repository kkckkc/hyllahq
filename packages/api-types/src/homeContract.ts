import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { deliveryRunStatusSchema } from './deliveriesContract';

/** The most AI proposals counted for the home page; more show as this many. */
export const HOME_PROPOSALS_COUNTED = 1000;

const workspaceParam = z.object({ workspace: z.string() });

export const homeAttentionSchema = z.object({
  change_requests: z.number().int().describe('Pending change requests the caller may approve'),
  ai_proposals: z
    .number()
    .int()
    .describe(`AI proposals the caller may read, counted up to ${HOME_PROPOSALS_COUNTED}`),
  ai_classifications: z
    .number()
    .int()
    .describe(
      `Categories and families AI proposes for records the caller may see, counted up to ${HOME_PROPOSALS_COUNTED}`
    ),
  ai_tags: z
    .number()
    .int()
    .describe(`Tags AI proposes for assets, counted up to ${HOME_PROPOSALS_COUNTED}`),
  conflicts: z.number().int().describe('Open conflicts the caller can read'),
  rejected_records: z
    .number()
    .int()
    .describe(
      'Records the caller can view with an open rejection, counted once for each channel that rejected them'
    ),
  licences_expiring: z.number().int().describe('Assets whose rights expire within 30 days')
});

export type HomeAttention = z.infer<typeof homeAttentionSchema>;

export const homeChannelSchema = z.object({
  channel: z.string(),
  records: z
    .number()
    .int()
    .describe('Records the caller can view that the channel is sent, from its catalog'),
  valid: z
    .number()
    .int()
    .describe('Of those, records complete in every locale of the channel and without a rejection'),
  rejected: z.number().int().describe('Of those, records with an open rejection'),
  last_delivery: z
    .object({
      target: z.string().describe('The name of the delivery target'),
      status: deliveryRunStatusSchema,
      records: z.number().int(),
      finished_at: z.string()
    })
    .nullable()
    .describe('The latest finished delivery to any target of the channel')
});

export type HomeChannel = z.infer<typeof homeChannelSchema>;

export const HOME_ACTIVITY_KINDS = ['import', 'bulk', 'job', 'record', 'configuration'] as const;
export const homeActivityKindSchema = z.enum(HOME_ACTIVITY_KINDS);
export type HomeActivityKind = z.infer<typeof homeActivityKindSchema>;

export const homeActivitySchema = z.object({
  id: z.string(),
  kind: homeActivityKindSchema.describe(
    'import, bulk or job: everything a background job changed; record: a change to records by a ' +
      'person or a token; configuration: a change to the model or settings'
  ),
  type: z.string().describe('The type of the first event, such as record.created'),
  occurred_at: z.string().describe('When the latest change of the item was made'),
  actor: z.string().nullable().describe('The name of the user or API token, null for the system'),
  records: z.number().int().describe('Records changed that the caller can see'),
  subject: z
    .object({
      kind: z.string().describe('record, or the kind of definition such as attribute'),
      id: z.string(),
      label: z.string().nullable(),
      entity_type_id: z.string().nullable().describe('For a record: its type')
    })
    .describe('The first record or definition changed'),
  job: z.string().nullable().describe('The job run, for import, bulk and job')
});

export type HomeActivity = z.infer<typeof homeActivitySchema>;

/** What a user sees first in a workspace: what needs them, how the channels do and what changed. */
export const homeContract = {
  home: {
    attention: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/home/attention',
        description: 'How many things wait for the caller, counting only what the caller can see'
      })
      .input(workspaceParam)
      .output(homeAttentionSchema),
    channels: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/home/channels',
        description:
          'For each channel, how many of the records the caller can view are valid and rejected, and its latest delivery'
      })
      .input(workspaceParam)
      .output(z.array(homeChannelSchema)),
    activity: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/home/activity',
        description:
          'Recent changes the caller can see, newest first. What a background job changed is one item'
      })
      .input(
        workspaceParam.extend({
          limit: z.coerce.number().int().min(1).max(50).default(15)
        })
      )
      .output(z.array(homeActivitySchema))
  }
};

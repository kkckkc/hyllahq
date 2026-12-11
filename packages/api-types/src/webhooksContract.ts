import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { eventTopicSchema } from './eventsContract';

export const WEBHOOK_STATUSES = ['active', 'paused', 'failing'] as const;

export const webhookSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  owner: z.string().describe('The user whose access the webhook shares'),
  name: z.string(),
  url: z.string(),
  topics: z.array(eventTopicSchema),
  catalogs: z.array(z.string()).describe('Limits records to these catalogs; empty for all'),
  locales: z.array(z.string()).describe('Limits values to these locales; empty for all'),
  attribute_groups: z
    .array(z.string())
    .describe('Limits values to attributes in these groups (ids); empty for all'),
  status: z.enum(WEBHOOK_STATUSES),
  status_reason: z.string().nullable().describe('Why the webhook is paused or failing'),
  position: z.number().int().describe('Events up to here have been delivered'),
  failure_count: z.number().int().describe('Failed attempts since the last delivery'),
  next_attempt_at: z.string().nullable(),
  last_delivery_at: z.string().nullable().describe('The last successful delivery'),
  last_error: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string()
});

export type Webhook = z.infer<typeof webhookSchema>;

const createdWebhookSchema = webhookSchema.extend({
  secret: z.string().describe('Signs every delivery. It is shown once and cannot be retrieved')
});

export type CreatedWebhook = z.infer<typeof createdWebhookSchema>;

export const webhookDeliverySchema = z.object({
  id: z.string(),
  kind: z.enum(['events', 'ping']),
  first_sequence: z.number().int().nullable(),
  last_sequence: z.number().int().nullable(),
  event_count: z.number().int(),
  attempt: z.number().int().describe('1 for the first attempt at these events'),
  status_code: z.number().int().nullable(),
  error: z.string().nullable(),
  succeeded: z.boolean(),
  duration_ms: z.number().int(),
  created_at: z.string()
});

export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

const workspaceParam = z.object({ workspace: z.string() });
const webhookParams = workspaceParam.extend({ id: z.string() });
const name = z.string().trim().min(1).max(100);
const url = z.url({ protocol: /^https?$/ }).max(2000);
const scope = {
  catalogs: z.array(z.string()),
  locales: z.array(z.string()),
  attribute_groups: z.array(z.string())
};

/**
 * Webhooks post the change feed to a URL, in order, retrying until it is received. A webhook
 * belongs to the user who creates it and sees what they see, optionally narrowed further. Users
 * manage their own; workspace administrators see all of the workspace. Only from a signed in
 * session, never with an API token.
 */
export const webhooksContract = {
  webhooks: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/webhooks' })
      .input(workspaceParam)
      .output(z.array(webhookSchema)),
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/webhooks/{id}' })
      .input(webhookParams)
      .output(webhookSchema),
    create: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/webhooks',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          name,
          url,
          topics: z.array(eventTopicSchema).min(1),
          catalogs: scope.catalogs.default([]),
          locales: scope.locales.default([]),
          attribute_groups: scope.attribute_groups.default([]),
          start: z
            .enum(['now', 'beginning'])
            .default('now')
            .describe('Deliver what changes from now on, or everything from the start')
        })
      )
      .output(createdWebhookSchema),
    update: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/webhooks/{id}',
        description:
          'Fields left out are kept. Setting the status to active resumes a paused or failing webhook at once'
      })
      .input(
        webhookParams.extend({
          name: name.optional(),
          url: url.optional(),
          topics: z.array(eventTopicSchema).min(1).optional(),
          catalogs: scope.catalogs.optional(),
          locales: scope.locales.optional(),
          attribute_groups: scope.attribute_groups.optional(),
          status: z.enum(['active', 'paused']).optional()
        })
      )
      .output(webhookSchema),
    delete: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/webhooks/{id}'
      })
      .input(webhookParams)
      .output(z.object({ ok: z.boolean() })),
    rotateSecret: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/webhooks/{id}/rotate-secret',
        description: 'Replaces the signing secret; the old one stops working at once'
      })
      .input(webhookParams)
      .output(z.object({ secret: z.string() })),
    setPosition: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/webhooks/{id}/position',
        description: 'Delivers again from a position (0 is the start), or skips to the latest'
      })
      .input(
        webhookParams.extend({
          position: z.union([z.number().int().min(0), z.literal('head')])
        })
      )
      .output(webhookSchema),
    test: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/webhooks/{id}/test',
        description: 'Sends a signed ping now and reports how it went'
      })
      .input(webhookParams)
      .output(webhookDeliverySchema),
    deliveries: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/webhooks/{id}/deliveries',
        description: 'Recent delivery attempts, newest first'
      })
      .input(
        webhookParams.extend({
          limit: z.coerce.number().int().min(1).max(200).default(50)
        })
      )
      .output(z.array(webhookDeliverySchema))
  }
};

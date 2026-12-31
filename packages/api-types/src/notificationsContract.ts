import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const NOTIFICATION_KINDS = [
  'asset.rights_expiring',
  'asset.rights_expired',
  'asset.missing',
  'document.missing',
  'document.expiring',
  'document.expired',
  'change.submitted',
  'change.approved',
  'change.rejected',
  'view.changed',
  'bulk.finished',
  'release.rollback',
  'release.approval',
  'release.recheck',
  'recurring.finished',
  'recurring.failed',
  'live.finished',
  'live.failed',
  'comment.mention',
  'comment.reply',
  'job.failed',
  'channel.rejected',
  'signal.alert',
  'security.alert',
  'audit.export_ready',
  'channel.issues_export_ready',
  'taxonomy.new_version'
] as const;
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/** What a user chooses delivery for; each covers one or more kinds. */
export const NOTIFICATION_EVENTS = [
  'mentions',
  'review_assigned',
  'job_failed',
  'channel_rejections',
  'signal_alerts',
  'replies',
  'changes_decided',
  'job_finished',
  'view_changes',
  'asset_rights',
  'release_rollback',
  'recurring_runs',
  'security_alerts',
  'taxonomy_updates'
] as const;
export const notificationEventSchema = z.enum(NOTIFICATION_EVENTS);
export type NotificationEvent = z.infer<typeof notificationEventSchema>;

const KIND_EVENTS: Record<NotificationKind, NotificationEvent> = {
  'comment.mention': 'mentions',
  'comment.reply': 'replies',
  'change.submitted': 'review_assigned',
  'change.approved': 'changes_decided',
  'change.rejected': 'changes_decided',
  'job.failed': 'job_failed',
  'bulk.finished': 'job_finished',
  'channel.rejected': 'channel_rejections',
  'signal.alert': 'signal_alerts',
  'view.changed': 'view_changes',
  'asset.rights_expiring': 'asset_rights',
  'asset.rights_expired': 'asset_rights',
  'asset.missing': 'asset_rights',
  'document.missing': 'asset_rights',
  'document.expiring': 'asset_rights',
  'document.expired': 'asset_rights',
  'release.rollback': 'release_rollback',
  'release.approval': 'review_assigned',
  'release.recheck': 'review_assigned',
  'recurring.finished': 'recurring_runs',
  'recurring.failed': 'job_failed',
  'live.finished': 'recurring_runs',
  'live.failed': 'job_failed',
  'security.alert': 'security_alerts',
  'audit.export_ready': 'job_finished',
  'channel.issues_export_ready': 'job_finished',
  'taxonomy.new_version': 'taxonomy_updates'
};
export const eventOfKind = (kind: NotificationKind) => KIND_EVENTS[kind];

/** The inbox. The other channels are email and those that plugins add. */
export const IN_APP_CHANNEL = 'in_app';
export const EMAIL_CHANNEL = 'email';
/** Email bundled into one message a day; a user gets an event by it or by email, not both. */
export const EMAIL_DIGEST_CHANNEL = 'email_digest';

const EMAILED_BY_DEFAULT: readonly NotificationEvent[] = [
  'mentions',
  'review_assigned',
  'job_failed',
  'channel_rejections',
  'signal_alerts',
  'security_alerts'
];

/** What applies until the user chooses otherwise. */
export const deliveredByDefault = (event: NotificationEvent, channel: string) =>
  channel === IN_APP_CHANNEL || (channel === EMAIL_CHANNEL && EMAILED_BY_DEFAULT.includes(event));

const preferencesSchema = z.object({
  channels: z
    .array(z.object({ code: z.string(), label: z.string() }))
    .describe('The channels that can be chosen, the inbox first'),
  events: z.array(
    z.object({
      event: notificationEventSchema,
      channels: z.record(z.string(), z.boolean()).describe('Whether each channel delivers it')
    })
  )
});
export type NotificationPreferences = z.infer<typeof preferencesSchema>;

export const notificationSchema = z.object({
  id: z.string(),
  kind: notificationKindSchema,
  title: z.string(),
  body: z.string(),
  asset_id: z.string().nullable().describe('The asset it is about, while it exists'),
  change_request_id: z
    .string()
    .nullable()
    .describe('The change request it is about, while it exists'),
  view_id: z.string().nullable().describe('The saved view it is about, while it exists'),
  job_run_id: z.string().nullable().describe('The bulk action or undo it is about'),
  release_channel: z.string().nullable(),
  entity_id: z.string().nullable().describe('The record it is about, while it exists'),
  release_id: z.string().nullable(),
  comment_thread_id: z
    .string()
    .nullable()
    .describe('The comment thread it is about, while the reader can see it'),
  tree_code: z.string().nullable().describe('The imported taxonomy it is about'),
  delivery_target: z
    .object({ channel: z.string(), id: z.string() })
    .nullable()
    .describe('The delivery target it is about'),
  read_at: z.string().nullable(),
  created_at: z.string()
});

export type Notification = z.infer<typeof notificationSchema>;

const workspaceParam = z.object({ workspace: z.string() });

/** The inbox of the signed in user in a workspace; it can only be read as a person. */
export const notificationsContract = {
  notifications: {
    list: oc
      .meta(access({ capability: 'data.view', session: true }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/notifications' })
      .input(
        workspaceParam.extend({
          unread_only: z
            .enum(['true', 'false'])
            .default('false')
            .transform(value => value === 'true'),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0),
          selected: z
            .string()
            .optional()
            .describe('A notification to list even when it is not delivered to the inbox')
        })
      )
      .output(
        z.object({
          items: z.array(notificationSchema),
          total: z.number().int(),
          unread: z.number().int()
        })
      ),
    markRead: oc
      .meta(access({ capability: 'data.view', session: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/notifications/read',
        description: 'Marks the given notifications as read, or every one when no ids are given'
      })
      .input(workspaceParam.extend({ ids: z.array(z.string()).max(500).optional() }))
      .output(z.object({ updated: z.number().int() })),
    preferences: {
      get: oc
        .meta(access({ capability: 'data.view', session: true }))
        .route({ method: 'GET', path: '/workspaces/{workspace}/notification-preferences' })
        .input(workspaceParam)
        .output(preferencesSchema),
      update: oc
        .meta(access({ capability: 'data.view', session: true }))
        .route({ method: 'PATCH', path: '/workspaces/{workspace}/notification-preferences' })
        .input(
          workspaceParam.extend({
            changes: z
              .array(
                z.object({
                  event: notificationEventSchema,
                  channel: z.string().max(100),
                  enabled: z.boolean()
                })
              )
              .max(200)
          })
        )
        .output(preferencesSchema)
    }
  }
};

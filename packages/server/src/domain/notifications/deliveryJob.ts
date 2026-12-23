import { authorizeSomewhere, type Capability } from '@hyllahq/api-types/permissions';
import { EMAIL_CHANNEL, type NotificationKind } from '@hyllahq/api-types/notificationsContract';
import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { translatorFor } from '../../i18n/translator';
import { pluginConfig } from '../../plugins/serverPlugin';
import { canSeeThread } from '../comments/commentService';
import type { EmailSender } from '../email/emailJobs';
import { notificationEmail } from '../email/emailTemplates';
import type { AnyJobDefinition, JobDefinition } from '../jobs/jobDefinition';
import { loadExternalConnectorConfig } from '../../config';
import {
  isExternalConnector,
  loadExternalNotifier,
  type ExternalConnectorEnv
} from '../externalConnectors/externalConnector';
import { PermanentJobError } from '../jobs/jobRetry';
import { toAccess } from '../workspace/access';
import { externalChannels } from './channels';
import type { NotificationDb } from './db/notificationsDatabase';
import { notificationDeliveryJob } from './deliveryPayload';
import { notificationText } from './notificationParams';

/** What a reader must be able to do, for the kinds that not everyone who sees records is told of. */
const NEEDED: Partial<Record<NotificationKind, Capability>> = {
  'security.alert': 'members.manage',
  'taxonomy.new_version': 'schema.edit'
};

/** The reader, if they may still be told: what they can see may have changed since it was made. */
export const readerOf = async (db: DatabaseAdapter, notification: NotificationDb) => {
  const { workspace_id: workspaceId, user_id: userId } = notification;
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) return null;
  const access = toAccess(user, await db.workspaces.listUserGrants(userId, workspaceId));
  const needed = NEEDED[notification.kind] ?? 'data.view';
  if (!authorizeSomewhere(access, needed)) return null;
  if (notification.kind === 'comment.mention' || notification.kind === 'comment.reply') {
    const thread = notification.comment_thread_id;
    if (!thread || !(await canSeeThread(db, { workspaceId, userId, access }, thread))) return null;
  }
  return user;
};

export const createNotificationDeliveryJob = (
  db: DatabaseAdapter,
  email: EmailSender | undefined,
  external: ExternalConnectorEnv = { config: loadExternalConnectorConfig({}) }
): AnyJobDefinition => {
  const job: JobDefinition<z.infer<typeof notificationDeliveryJob.payloadSchema>> = {
    ...notificationDeliveryJob,
    handler: async context => {
      const { notificationId, channel: code } = context.payload;
      const notification = await db.notifications.getNotification(notificationId);
      const user = notification && (await readerOf(db, notification));
      if (!notification || !user) return { sent: false };

      const channel = (await externalChannels(db, notification.workspace_id)).find(
        candidate => candidate.code === code
      );
      const translator = translatorFor(user);
      const text = notification.params
        ? notificationText(notification.params, translator)
        : { title: notification.title, body: notification.body };
      const url = email
        ? `${email.publicAppUrl}/${encodeURIComponent(notification.workspace_id)}/inbox?n=${notification.id}`
        : null;

      if (code === EMAIL_CHANNEL) {
        if (!email) throw new PermanentJobError('Email is not configured');
        if (!user.email) return { sent: false };
        await email.send(
          context,
          user.email,
          notificationEmail(translator, { ...text, url: url! })
        );
        return { sent: true };
      }
      const message = {
        recipient: { user_id: user.id, name: user.display_name, email: user.email },
        workspace_id: notification.workspace_id,
        language: translator.language,
        ...text,
        url,
        idempotency_key: `${notification.id}:${code}`
      };
      if (isExternalConnector(code)) {
        // Crashes are thrown and retried; limits and guest errors are permanent
        const notifier = await loadExternalNotifier(db, external, notification.workspace_id, code);
        await notifier.deliver(message, context.signal);
        return { sent: true };
      }
      if (!channel?.plugin) {
        throw new PermanentJobError(`The notification channel '${code}' is not installed`);
      }
      await channel.plugin.channel.deliver(message, {
        config: pluginConfig(channel.plugin.code),
        signal: context.signal
      });
      return { sent: true };
    }
  };
  return job;
};

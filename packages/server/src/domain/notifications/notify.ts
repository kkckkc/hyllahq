import {
  deliveredByDefault,
  EMAIL_CHANNEL,
  EMAIL_DIGEST_CHANNEL,
  eventOfKind,
  IN_APP_CHANNEL
} from '@hyllahq/api-types/notificationsContract';
import type { DatabaseAdapter } from '../../db/database';
import { enqueueJob } from '../jobs/enqueueJob';
import { externalChannels } from './channels';
import type { NotificationDb } from './db/notificationsDatabase';
import { notificationDeliveryJob } from './deliveryPayload';

/**
 * Tells a user something, where they chose to hear about it. Returns whether it is new: one with
 * the same dedupe key is neither saved nor delivered again.
 */
export const notify = (db: DatabaseAdapter, notification: NotificationDb): Promise<boolean> =>
  db.core.transaction(async tx => {
    const event = eventOfKind(notification.kind);
    const chosen = (
      await tx.notifications.listPreferences(notification.workspace_id, notification.user_id)
    ).filter(preference => preference.event === event);
    const wants = (channel: string) =>
      chosen.find(preference => preference.channel === channel)?.enabled ??
      deliveredByDefault(event, channel);

    const channels = (await externalChannels(tx, notification.workspace_id)).map(
      ({ code }) => code
    );
    // Email as it happens wins over the digest of a user who somehow chose both
    const digest =
      channels.includes(EMAIL_DIGEST_CHANNEL) &&
      wants(EMAIL_DIGEST_CHANNEL) &&
      !(channels.includes(EMAIL_CHANNEL) && wants(EMAIL_CHANNEL));

    const saved = await tx.notifications.createNotification({
      ...notification,
      in_app: wants(IN_APP_CHANNEL),
      digest_pending: digest
    });
    if (!saved) return false;
    for (const code of channels) {
      // The digest job sends what waits for it
      if (code === EMAIL_DIGEST_CHANNEL || !wants(code)) continue;
      // No creator, so that a delivery that fails is not itself news
      await enqueueJob(
        tx,
        notificationDeliveryJob,
        { notificationId: notification.id, channel: code },
        { dedupeKey: `${notification.id}:${code}` }
      );
    }
    return true;
  });

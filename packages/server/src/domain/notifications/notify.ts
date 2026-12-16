import {
  deliveredByDefault,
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

    const saved = await tx.notifications.createNotification({
      ...notification,
      in_app: wants(IN_APP_CHANNEL)
    });
    if (!saved) return false;
    for (const { code } of externalChannels()) {
      if (!wants(code)) continue;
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

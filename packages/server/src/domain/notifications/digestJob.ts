import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { translatorFor } from '../../i18n/translator';
import type { EmailSender } from '../email/emailJobs';
import { notificationDigestEmail } from '../email/emailTemplates';
import type { AnyJobDefinition, JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import type { SystemSchedule } from '../jobs/scheduling';
import { readerOf } from './deliveryJob';
import { notificationDigestJob } from './deliveryPayload';
import { notificationText } from './notificationParams';

/** Who chose the digest are emailed once a day, in the morning in Europe. */
export const notificationDigestSchedule: SystemSchedule = {
  name: 'send-notification-digests',
  jobType: notificationDigestJob.type,
  recurrence: { type: 'daily', timeUtc: '06:30' }
};

/** What a digest lists; the rest is in the inbox. */
const MAX_LISTED = 50;

/**
 * Emails each user one message per workspace with what has waited for their digest. What they can
 * no longer see, or cannot be emailed, is dropped. A user whose email fails does not hold back the
 * others: the run fails after the rest are sent, and a retry sends only what is left.
 */
export const createNotificationDigestJob = (
  db: DatabaseAdapter,
  email: EmailSender | undefined
): AnyJobDefinition => {
  const job: JobDefinition<z.infer<typeof notificationDigestJob.payloadSchema>> = {
    ...notificationDigestJob,
    handler: async context => {
      // What waits is kept until email is set up again
      if (!email) return { sent: 0 };
      let sent = 0;
      let failure: unknown;
      for (const {
        workspace_id: workspaceId,
        user_id: userId
      } of await db.notifications.listDigestRecipients()) {
        context.signal.throwIfAborted();
        const waiting = await db.notifications.listDigestNotifications(workspaceId, userId);
        try {
          const listed: { title: string; body: string }[] = [];
          let reader: Awaited<ReturnType<typeof readerOf>> = null;
          for (const notification of waiting) {
            const user = await readerOf(db, notification);
            if (!user?.email) continue;
            reader = user;
            const translator = translatorFor(user);
            listed.push(
              notification.params
                ? notificationText(notification.params, translator)
                : { title: notification.title, body: notification.body }
            );
          }
          const workspace = await db.workspaces.getWorkspace(workspaceId);
          if (reader?.email && workspace) {
            await email.send(
              context,
              reader.email,
              notificationDigestEmail(translatorFor(reader), {
                workspace: workspace.name,
                notifications: listed.slice(0, MAX_LISTED),
                more: Math.max(0, listed.length - MAX_LISTED),
                url: `${email.publicAppUrl}/${encodeURIComponent(workspaceId)}/inbox`
              })
            );
            sent += 1;
          }
        } catch (error) {
          // Not sent, and not to be sent: it would hold back the digests of the others every day
          if (!(error instanceof PermanentJobError)) {
            failure ??= error;
            continue;
          }
        }
        await db.notifications.clearDigest(waiting.map(notification => notification.id));
      }
      if (failure) throw failure;
      return { sent };
    }
  };
  return job;
};

import { z } from 'zod';

export const notificationDeliveryJob = {
  type: 'notification.deliver',
  payloadSchema: z.object({ notificationId: z.string(), channel: z.string() }),
  maxAttempts: 5
};

/** Sends the notifications that wait for the daily digest of their users. */
export const notificationDigestJob = {
  type: 'notification.digest',
  payloadSchema: z.object({}),
  maxAttempts: 3
};

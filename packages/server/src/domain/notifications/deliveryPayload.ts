import { z } from 'zod';

export const notificationDeliveryJob = {
  type: 'notification.deliver',
  payloadSchema: z.object({ notificationId: z.string(), channel: z.string() }),
  maxAttempts: 5
};

import { LIVE_DELIVERY_JOB_TYPE } from '@hyllahq/api-types/liveDelivery';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { enqueueJob } from '../jobs/enqueueJob';

export const livePayloadSchema = z.object({
  live_delivery_id: z.string(),
  /** Sends a target that gets only changes everything. */
  full: z.boolean().optional(),
  /** It came due while another delivery was underway, which has ended. */
  waited: z.boolean().optional()
});
export type LivePayload = z.infer<typeof livePayloadSchema>;

/**
 * Starts the full delivery that came due while the one that ends now was underway, if any. Call it
 * in the transaction that ends the delivery. When that never happens, as for one that is cancelled,
 * the next scheduled delivery is the full one.
 */
export const startDueFull = async (
  tx: DatabaseAdapter,
  { id, workspace_id, channel_code }: DeliveryTargetDb
) => {
  // The job that finds a delivery underway holds the target, so what it left is seen after this
  await tx.locales.isChannelPaused(workspace_id, channel_code);
  const target = await tx.deliveries.getTarget(workspace_id, channel_code, id, true);
  if (target?.send !== 'changes') return;
  const live = await tx.liveDeliveries.getDeliveryOfTarget(id);
  if (!live?.full_due) return;
  await enqueueJob<LivePayload>(
    tx,
    { type: LIVE_DELIVERY_JOB_TYPE, payloadSchema: livePayloadSchema },
    { live_delivery_id: live.id, full: true, waited: true }
  );
};

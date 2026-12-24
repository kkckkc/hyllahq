import { markReadinessStale } from '../readiness/markStale';
import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { notifyRejections } from '../readiness/rejectionNotifications';
import type { ChannelRejectionDb } from '../rejections/db/rejectionsDatabase';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

const MAX_REASON = 1000;

export type ItemRejections = {
  entity_id: string;
  /** The rejections made for it before, which these replace. */
  rejection_ids: readonly string[];
  found: readonly { field: string | null; code: string; reason: string }[];
};

/**
 * Makes the channel reject records for what a receiver found wrong with them, in place of what it
 * found before. Those who watch the channel are told once for all of them. Call it in a
 * transaction. Returns the ids of the new rejections by record.
 */
export const replaceItemRejections = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'workspace_id' | 'channel_code'>,
  items: readonly ItemRejections[]
): Promise<Map<string, string[]>> => {
  const { workspace_id: workspace, channel_code: channel } = target;
  const ids = items.filter(item => item.found.length > 0).map(item => item.entity_id);
  // A record merged away or deleted since it was sent has nothing to show them on
  const present = new Set(
    ids.length === 0 ? [] : (await db.entities.getEntities(workspace, ids)).map(({ id }) => id)
  );
  const open = await db.rejections.listRejections(workspace, [...present], channel);
  const now = new Date();
  const created = items
    .filter(item => present.has(item.entity_id))
    .flatMap(({ entity_id, found }) =>
      found.map(
        ({ field, code, reason }): ChannelRejectionDb => ({
          id: randomUUID(),
          workspace_id: workspace,
          channel_code: channel,
          entity_id,
          locale: '',
          field,
          code: code.slice(0, 100) || null,
          reason: reason.slice(0, MAX_REASON),
          created_at: now
        })
      )
    );
  for (const id of items.flatMap(item => item.rejection_ids)) {
    await db.rejections.deleteRejection(workspace, id);
  }
  await db.rejections.createRejections(created);
  await markReadinessStale(db, workspace, { entityIds: items.map(item => item.entity_id) });
  await notifyRejections(db, workspace, channel, created, open);
  const byRecord = new Map<string, string[]>();
  for (const { id, entity_id } of created) {
    byRecord.set(entity_id, [...(byRecord.get(entity_id) ?? []), id]);
  }
  return byRecord;
};

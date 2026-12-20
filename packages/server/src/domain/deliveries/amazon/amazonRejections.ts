import { randomUUID } from 'node:crypto';
import type { AmazonIssue } from '@hyllahq/api-types/amazon';
import type { DatabaseAdapter } from '../../../db/database';
import { notifyRejections } from '../../readiness/rejectionNotifications';
import type { AmazonItemDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { channelFieldOf } from './amazonItem';

const MAX_REASON = 1000;

/**
 * Makes the channel reject a record for the errors Amazon has about its listing, in place of what
 * it was rejected for before. Warnings reject nothing. Call it in a transaction. Returns the ids.
 */
export const replaceAmazonRejections = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  item: Pick<AmazonItemDb, 'entity_id' | 'product_type' | 'rejection_ids'>,
  issues: readonly AmazonIssue[]
) => {
  const workspace = target.workspace_id;
  const settings = target.amazon!;
  const fieldOf = channelFieldOf(
    settings,
    settings.product_types.find(entry => entry.product_type === item.product_type)
  );
  // A record merged away or deleted since it was sent has nothing to show them on
  const present = (await db.entities.getEntity(workspace, item.entity_id)) !== null;
  const errors = present ? issues.filter(issue => issue.severity === 'ERROR') : [];
  if (errors.length === 0 && item.rejection_ids.length === 0) return [];
  const open = await db.rejections.listRejections(workspace, [item.entity_id], target.channel_code);
  const now = new Date();
  const created = errors.map(({ code, message, attributes }) => ({
    id: randomUUID(),
    workspace_id: workspace,
    channel_code: target.channel_code,
    entity_id: item.entity_id,
    locale: '',
    field: attributes[0] === undefined ? null : fieldOf(attributes[0]),
    code: code.slice(0, 100) || null,
    reason: `${attributes.length ? `${attributes.join(', ')}: ` : ''}${message}`.slice(
      0,
      MAX_REASON
    ),
    created_at: now
  }));
  for (const id of item.rejection_ids) await db.rejections.deleteRejection(workspace, id);
  await db.rejections.createRejections(created);
  await notifyRejections(db, workspace, target.channel_code, created, open);
  return created.map(row => row.id);
};

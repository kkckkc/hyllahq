import { markReadinessStale } from '../readiness/markStale';
import type { Access } from '@hyllahq/api-types/permissions';
import { visibleTo } from '../workspace/recordAccess';
import { randomUUID } from 'node:crypto';
import type { GdsnItemStatus, GdsnResponseResult, GdsnStatus } from '@hyllahq/api-types/gdsn';
import type { DatabaseAdapter } from '../../db/database';
import { notifyRejections } from '../readiness/rejectionNotifications';
import type { ChannelRejectionDb } from '../rejections/db/rejectionsDatabase';
import { subtree } from '../values/valueService';
import type { DeliveryTargetDb, GdsnItemDb, GdsnResponseDb } from './db/deliveriesDatabase';
import type { GdsnAnswer } from './gdsnResponse';

const MAX_REASON = 1000;

/**
 * Where an item stands: a rejection by anyone outweighs the rest, and what the recipients say
 * outweighs what the pool said about the message.
 */
export const statusOfResponses = (responses: readonly GdsnResponseDb[]): GdsnStatus => {
  if (responses.some(response => response.status === 'rejected')) return 'rejected';
  const recipients = responses.filter(response => response.recipient_gln !== '');
  const open = (['review', 'received'] as const).find(status =>
    recipients.some(response => response.status === status)
  );
  return open ?? recipients[0]?.status ?? responses[0]?.status ?? 'sent';
};

const matches = (item: GdsnItemDb, target: DeliveryTargetDb, match: GdsnAnswer['match']) => {
  if ('transactionId' in match) return item.transaction_id === match.transactionId;
  if ('messageId' in match) return item.message_id === match.messageId;
  return (
    item.gtin === match.gtin.padStart(14, '0') &&
    (match.targetMarket === null || match.targetMarket === target.gdsn?.target_market)
  );
};

/** The rejections of the channel that stand for what rejects the item now. */
const rejectionsOf = (
  target: DeliveryTargetDb,
  item: GdsnItemDb,
  responses: readonly GdsnResponseDb[],
  now: Date
): ChannelRejectionDb[] =>
  responses
    .filter(response => response.status === 'rejected')
    .flatMap(response => {
      const by = response.recipient_gln === '' ? '' : `${response.recipient_gln}: `;
      const messages =
        response.messages.length > 0
          ? response.messages
          : [{ code: null, text: 'Rejected by the data pool' }];
      return messages.map(({ code, text }) => ({
        id: randomUUID(),
        workspace_id: target.workspace_id,
        channel_code: target.channel_code,
        entity_id: item.entity_id,
        locale: '',
        field: null,
        code: code?.slice(0, 100) ?? null,
        reason: `${by}${text}`.slice(0, MAX_REASON),
        created_at: now
      }));
    });

/**
 * Stores what a response says about the items of the target, and makes the channel reject the
 * records that are rejected. Call it in a transaction. The same response can be applied again.
 */
export const applyGdsnResponse = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  answers: readonly GdsnAnswer[]
): Promise<GdsnResponseResult> => {
  const now = new Date();
  const items = await db.deliveries.listGdsnItems(target.id);
  const touched = new Map<string, GdsnItemDb>();
  let matched = 0;
  for (const answer of answers) {
    const found = items.filter(item => matches(item, target, answer.match));
    if (found.length > 0) matched++;
    for (const item of found) {
      // A record merged away or deleted since it was sent has nothing to show the answer on
      if ((await db.entities.getEntity(target.workspace_id, item.entity_id)) === null) continue;
      touched.set(item.entity_id, item);
      await db.deliveries.saveGdsnResponse({
        target_id: target.id,
        entity_id: item.entity_id,
        recipient_gln: answer.recipient,
        status: answer.status,
        messages: answer.messages,
        received_at: now
      });
    }
  }

  const ids = [...touched.keys()];
  const responses = await db.deliveries.listGdsnResponses(target.id, ids);
  // Read before they are replaced, so that what was open already is not news
  const open = await db.rejections.listRejections(target.workspace_id, ids, target.channel_code);
  const created: ChannelRejectionDb[] = [];
  let rejected = 0;
  for (const item of touched.values()) {
    const own = responses.filter(response => response.entity_id === item.entity_id);
    const rows = rejectionsOf(target, item, own, now);
    for (const id of item.rejection_ids) {
      await db.rejections.deleteRejection(target.workspace_id, id);
    }
    const status = statusOfResponses(own);
    if (status === 'rejected') rejected++;
    await db.deliveries.saveGdsnItem({
      ...item,
      status,
      // A pool or a recipient that does not reject an item holds it
      accepted: item.accepted || own.some(response => response.status !== 'rejected'),
      rejection_ids: rows.map(row => row.id)
    });
    created.push(...rows);
  }
  await db.rejections.createRejections(created);
  await markReadinessStale(db, target.workspace_id, { entityIds: ids });
  await notifyRejections(db, target.workspace_id, target.channel_code, created, open);
  return { matched, unmatched: answers.length - matched, rejected };
};

/** How a record and the variants below it stand at the pools they have been sent to. */
export const gdsnStatusOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  access?: Access
): Promise<GdsnItemStatus[]> => {
  const allIds = await subtree(db, workspaceId, entityId);
  const ids =
    access === undefined
      ? allIds
      : (await visibleTo(db, access, await db.entities.getEntities(workspaceId, allIds))).map(
          entity => entity.id
        );
  const items = await db.deliveries.listGdsnItemsOfEntities(workspaceId, ids);
  const statuses: GdsnItemStatus[] = [];
  for (const item of items) {
    const target = await db.deliveries.getTargetById(item.target_id);
    if (target === null) continue;
    const responses = await db.deliveries.listGdsnResponses(target.id, [item.entity_id]);
    statuses.push({
      target_id: target.id,
      target_name: target.name,
      channel: target.channel_code,
      entity_id: item.entity_id,
      gtin: item.gtin,
      status: item.status,
      sent_at: item.sent_at.toISOString(),
      responses: responses.map(response => ({
        recipient_gln: response.recipient_gln,
        status: response.status,
        messages: response.messages,
        received_at: response.received_at.toISOString()
      }))
    });
  }
  return statuses;
};

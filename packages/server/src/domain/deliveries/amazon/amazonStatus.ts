import type { AmazonItemStatus } from '@hyllahq/api-types/amazon';
import type { DatabaseAdapter } from '../../../db/database';
import { subtree } from '../../values/valueService';

/** How a record and the variants below it are listed at the targets that list on Amazon. */
export const amazonStatusOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string
): Promise<AmazonItemStatus[]> => {
  const ids = await subtree(db, workspaceId, entityId);
  const items = await db.deliveries.listAmazonItemsOfEntities(workspaceId, ids);
  const statuses: AmazonItemStatus[] = [];
  for (const item of items) {
    const target = await db.deliveries.getTargetById(item.target_id);
    if (target === null) continue;
    statuses.push({
      target_id: target.id,
      target_name: target.name,
      channel: target.channel_code,
      entity_id: item.entity_id,
      sku: item.sku,
      product_type: item.product_type,
      asin: item.asin,
      status: item.status,
      issues: item.issues,
      sent_at: item.sent_at.toISOString(),
      checked_at: item.checked_at?.toISOString() ?? null
    });
  }
  return statuses;
};

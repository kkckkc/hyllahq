import type { MerchantItemStatus } from '@hyllahq/api-types/googleMerchant';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../../db/database';
import { subtree } from '../../values/valueService';
import { visibleTo } from '../../workspace/recordAccess';

/** How a record and the variants below it stand at the targets that use Merchant Center. */
export const merchantStatusOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  access: Access
): Promise<MerchantItemStatus[]> => {
  const entities = await db.entities.getEntities(
    workspaceId,
    await subtree(db, workspaceId, entityId)
  );
  const ids = (await visibleTo(db, access, entities)).map(entity => entity.id);
  const statuses: MerchantItemStatus[] = [];
  for (const item of await db.deliveries.listMerchantItemsOfEntities(workspaceId, ids)) {
    const target = await db.deliveries.getTargetById(item.target_id);
    if (target === null) continue;
    statuses.push({
      target_id: target.id,
      target_name: target.name,
      channel: target.channel_code,
      entity_id: item.entity_id,
      offer_id: item.offer_id,
      status: item.status,
      issues: item.issues,
      sent_at: item.sent_at.toISOString(),
      checked_at: item.checked_at?.toISOString() ?? null
    });
  }
  return statuses;
};

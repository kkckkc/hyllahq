import type { TargetMatch } from '@hyllahq/api-types/readinessContract';
import type { DatabaseAdapter } from '../../db/database';
import { searchCriteria } from '../releases/releaseCriteria';
import { publisherAccess } from '../workspacePublications/publicationAccess';
import { reasonOf } from './liveCriteria';

/**
 * Whether the criteria of each target that has them let a product through, apart from whether it is
 * ready. They are searched as their owner, as a delivery does.
 */
export const targetMatchesOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  product: string
): Promise<TargetMatch[]> => {
  const matches: TargetMatch[] = [];
  for (const channel of await db.locales.listChannels(workspaceId)) {
    for (const target of await db.deliveries.listTargets(workspaceId, channel.code)) {
      const live = await db.liveDeliveries.getDeliveryOfTarget(target.id);
      if (live === null || live.selection === null) continue;
      const { owner_id, selection } = live;
      const access = await publisherAccess(db, workspaceId, owner_id);
      let matched: boolean | null = null;
      if (access !== null) {
        const asked = {
          workspace_id: workspaceId,
          created_by: owner_id,
          locale: target.locale,
          selection
        };
        try {
          const { products } = await searchCriteria(db, access, asked, channel, [product]);
          matched = products.length > 0;
        } catch (error) {
          if (reasonOf(error) === null) throw error;
        }
      }
      matches.push({ channel: channel.code, id: target.id, name: target.name, matched });
    }
  }
  return matches;
};

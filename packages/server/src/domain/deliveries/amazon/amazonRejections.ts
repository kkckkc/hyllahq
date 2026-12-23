import type { AmazonIssue } from '@hyllahq/api-types/amazon';
import type { DatabaseAdapter } from '../../../db/database';
import type { AmazonItemDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { replaceItemRejections } from '../itemRejections';
import { channelFieldOf } from './amazonItem';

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
  const settings = target.amazon!;
  const fieldOf = channelFieldOf(
    settings,
    settings.product_types.find(entry => entry.product_type === item.product_type)
  );
  const found = issues
    .filter(issue => issue.severity === 'ERROR')
    .map(({ code, message, attributes }) => ({
      field: attributes[0] === undefined ? null : fieldOf(attributes[0]),
      code,
      reason: `${attributes.length ? `${attributes.join(', ')}: ` : ''}${message}`
    }));
  const created = await replaceItemRejections(db, target, [
    { entity_id: item.entity_id, rejection_ids: item.rejection_ids, found }
  ]);
  return created.get(item.entity_id) ?? [];
};

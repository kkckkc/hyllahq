import { sendsAssets } from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { resolveRecordAssets, type SentAsset } from '../channels/exportAssets';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { fingerprint } from '../releases/fingerprint';
import { receivedRow } from '../releases/targetPlan';
import { assetsFolderOf } from './assetPaths';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

/**
 * The products with a record whose assets the target would be sent otherwise than it holds them.
 * The change feed does not tell of all that decides them: the default alt text of an image, a
 * rendition that is ready, or rights that ended. All that the target holds is looked at, as a record
 * without assets can have got one that way.
 */
export const staleAssetRoots = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  channel: ChannelDb,
  access: Access
): Promise<string[]> => {
  if (!sendsAssets(target)) return [];
  const listed = await db.listings.listedAssets(target.id);
  const now = await resolveRecordAssets(
    db,
    { channel, locale: target.locale },
    listed.map(({ entity_id }) => entity_id),
    access,
    assetsFolderOf(target) !== null
  );
  const settings = { ...target, fast_path: null, renamed_fields: null };
  const received = (assets: SentAsset[] | undefined) =>
    fingerprint(
      receivedRow(settings, {
        entity_id: '',
        level: 0,
        values: {},
        ...(assets === undefined ? {} : { assets })
      })
    );
  const stale = listed.filter(
    ({ entity_id, assets }) => received(assets ?? undefined) !== received(now.get(entity_id))
  );
  return [...new Set(stale.map(({ root_id }) => root_id))];
};

import type { DatabaseAdapter } from '../../db/database';

export const MAIN_IMAGE_ROLE = 'main';

/**
 * The main image of each record, as its own link in the role, when the asset has a thumbnail.
 * Records without one are left out.
 */
export const readMainImages = async (
  db: DatabaseAdapter,
  workspace: string,
  entityIds: readonly string[]
) => {
  const mainImages = new Map<string, { asset_id: string; updated_at: string }>();
  if (entityIds.length === 0) return mainImages;
  const links = await db.assetLinks.listLinks(workspace, [...entityIds]);
  const mainLinks = new Map<string, string>();
  for (const link of links) {
    if (link.role_code === MAIN_IMAGE_ROLE && !mainLinks.has(link.entity_id)) {
      mainLinks.set(link.entity_id, link.asset_id);
    }
  }
  const assets = new Map<string, { updated_at: string } | null>();
  for (const assetId of new Set(mainLinks.values())) {
    const asset = await db.assets.getAsset(workspace, assetId);
    assets.set(
      assetId,
      asset?.has_thumbnail ? { updated_at: asset.updated_at.toISOString() } : null
    );
  }
  for (const [entityId, assetId] of mainLinks) {
    const asset = assets.get(assetId);
    if (asset) mainImages.set(entityId, { asset_id: assetId, updated_at: asset.updated_at });
  }
  return mainImages;
};

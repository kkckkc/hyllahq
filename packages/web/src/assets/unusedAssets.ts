import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';

/**
 * The assets that the changes unlink from a record, given the links it has before they are saved.
 * A link that was never saved is left out, and so is an asset whose file lives in a DAM.
 */
export const unlinkedAssets = (
  changes: readonly StructuralChange[],
  links: readonly EntityAsset[]
): Asset[] => {
  const unlinked = new Set(
    changes.flatMap(change => (change.kind === 'asset.unlink' ? [change.link_id] : []))
  );
  const assets = links
    .filter(link => unlinked.has(link.id) && link.asset.dam === null)
    .map(link => link.asset);
  return [...new Map(assets.map(asset => [asset.id, asset])).values()];
};

/** The assets that no record links, and whose file is kept here rather than in a DAM. */
export const deletableAssets = (assets: readonly Asset[]) =>
  assets.filter(asset => asset.usage_count === 0 && asset.dam === null);

import type { QueryClient } from '@tanstack/react-query';
import type { Asset } from '@hyllahq/api-types/assetsContract';

type ThumbnailState = Pick<Asset, 'content_type' | 'has_thumbnail' | 'updated_at'>;

const MINUTE = 60_000;

/** Whether the job server may still produce a preview of the asset. */
export const awaitsThumbnail = (asset: Pick<Asset, 'content_type' | 'has_thumbnail'>) =>
  !asset.has_thumbnail &&
  (asset.content_type === 'video/mp4' || asset.content_type === 'application/pdf');

/**
 * How often to recheck active views for previews produced by the job server: often while a file is
 * new, then less, and no more once it is so old that a preview most likely cannot be made.
 */
export const thumbnailRefreshInterval = (
  assets: readonly ThumbnailState[] | undefined,
  now = Date.now()
) => {
  const newest = Math.max(
    ...(assets ?? []).filter(awaitsThumbnail).map(asset => Date.parse(asset.updated_at))
  );
  const age = now - newest;
  if (age < MINUTE) return 2_000;
  return age < 10 * MINUTE ? 15_000 : false;
};

/** Takes over the thumbnails that were generated since the items were read, and nothing else. */
export const withThumbnails = <Item extends { asset: Asset }>(
  items: readonly Item[],
  fresh: readonly Asset[]
): Item[] =>
  items.map(item => {
    if (!awaitsThumbnail(item.asset)) return item;
    const found = fresh.find(asset => asset.id === item.asset.id);
    // An older answer can be about a file that has been replaced since
    if (!found?.has_thumbnail || Date.parse(found.updated_at) < Date.parse(item.asset.updated_at)) {
      return item;
    }
    return {
      ...item,
      asset: { ...item.asset, has_thumbnail: true, updated_at: found.updated_at }
    };
  });

/**
 * Invalidates everything that shows a record's assets or follows from them. The keys cover the
 * whole workspace, since the records below inherit what changed.
 */
export const invalidateAssetData = (queryClient: QueryClient, workspace: string) =>
  Promise.all(
    [
      ['entityAssets', workspace],
      ['assetPreview', workspace],
      ['assets', workspace],
      ['disallowedLinks', workspace],
      ['history', workspace],
      ['values', workspace],
      ['completeness']
    ].map(queryKey => queryClient.invalidateQueries({ queryKey }))
  );

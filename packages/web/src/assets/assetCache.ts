import type { QueryClient } from '@tanstack/react-query';
import type { Asset } from '@hyllahq/api-types/assetsContract';

/** Recheck active views for previews produced by the job server. */
export const thumbnailRefreshInterval = (
  assets: readonly Pick<Asset, 'content_type' | 'has_thumbnail'>[] | undefined
) =>
  assets?.some(
    asset =>
      !asset.has_thumbnail &&
      (asset.content_type === 'video/mp4' || asset.content_type === 'application/pdf')
  )
    ? 15_000
    : false;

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

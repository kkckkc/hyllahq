import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import { useQueries } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { awaitsThumbnail, thumbnailRefreshInterval, withThumbnails } from './assetCache';

/**
 * The assets of a preview of unsaved changes, with the thumbnails generated after it was made. The
 * preview itself is not read again, as that would accept what others changed without a review.
 */
export const usePreviewThumbnails = (workspace: string, items: readonly EntityAsset[]) => {
  const awaiting = new Map(
    items.filter(item => awaitsThumbnail(item.asset)).map(item => [item.asset.id, item.asset])
  );
  const fresh = useQueries({
    queries: [...awaiting.values()].map(asset => ({
      queryKey: ['assets', workspace, 'thumbnail', asset.id],
      queryFn: () => api.assets.get({ workspace, id: asset.id }),
      // Falls back to the asset of the preview, so that a failed request is tried again
      refetchInterval: (query: { state: { data?: typeof asset | undefined } }) =>
        thumbnailRefreshInterval([query.state.data ?? asset])
    }))
  });
  return withThumbnails(
    items,
    fresh.flatMap(result => result.data ?? [])
  );
};

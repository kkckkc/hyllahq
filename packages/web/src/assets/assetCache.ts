import type { QueryClient } from '@tanstack/react-query';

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
      ['history', workspace],
      ['values', workspace],
      ['completeness']
    ].map(queryKey => queryClient.invalidateQueries({ queryKey }))
  );

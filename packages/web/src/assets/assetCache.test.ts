import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateAssetData, thumbnailRefreshInterval } from './assetCache';

describe('thumbnail refresh', () => {
  it('polls only when a video or PDF thumbnail is missing', () => {
    expect(thumbnailRefreshInterval(undefined)).toBe(false);
    expect(thumbnailRefreshInterval([{ content_type: 'image/png', has_thumbnail: false }])).toBe(
      false
    );
    for (const content_type of ['video/mp4', 'application/pdf']) {
      expect(thumbnailRefreshInterval([{ content_type, has_thumbnail: false }])).toBe(15_000);
      expect(thumbnailRefreshInterval([{ content_type, has_thumbnail: true }])).toBe(false);
    }
  });
});

const keysOf = (workspace: string) => [
  ['entityAssets', workspace, 'model'],
  ['entityAssets', workspace, 'variant'],
  ['assetPreview', workspace, 'variant', 'web', 'en'],
  ['assets', workspace, 'usage', 'asset'],
  ['disallowedLinks', workspace, 'type', 0],
  ['history', workspace, 'model', 'list', 1],
  ['values', workspace, 'variant', 'completeness']
];

describe('invalidateAssetData', () => {
  it('invalidates what follows from asset links on every record of the workspace', async () => {
    const queryClient = new QueryClient();
    const stale = [...keysOf('one'), ['completeness', 'overview', 'one', null]];
    const fresh = keysOf('two');
    for (const key of [...stale, ...fresh]) queryClient.setQueryData(key, []);

    await invalidateAssetData(queryClient, 'one');

    for (const key of stale) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of fresh) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });
});

import type { Asset } from '@hyllahq/api-types/assetsContract';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateAssetData, thumbnailRefreshInterval, withThumbnails } from './assetCache';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');
const ago = (seconds: number) => new Date(NOW - seconds * 1_000).toISOString();
const pdf = (seconds: number, has_thumbnail = false) => ({
  content_type: 'application/pdf',
  has_thumbnail,
  updated_at: ago(seconds)
});

describe('thumbnailRefreshInterval', () => {
  it('polls only when a video or PDF thumbnail is missing', () => {
    expect(thumbnailRefreshInterval(undefined, NOW)).toBe(false);
    expect(thumbnailRefreshInterval([], NOW)).toBe(false);
    expect(thumbnailRefreshInterval([{ ...pdf(0), content_type: 'image/png' }], NOW)).toBe(false);
    for (const content_type of ['video/mp4', 'application/pdf']) {
      expect(thumbnailRefreshInterval([{ ...pdf(0), content_type }], NOW)).toBe(2_000);
      expect(thumbnailRefreshInterval([{ ...pdf(0, true), content_type }], NOW)).toBe(false);
    }
  });

  it('slows down as the file gets older, then gives up', () => {
    // The clock of the browser can be behind that of the server
    expect(thumbnailRefreshInterval([pdf(-30)], NOW)).toBe(2_000);
    expect(thumbnailRefreshInterval([pdf(59)], NOW)).toBe(2_000);
    expect(thumbnailRefreshInterval([pdf(60)], NOW)).toBe(15_000);
    expect(thumbnailRefreshInterval([pdf(599)], NOW)).toBe(15_000);
    expect(thumbnailRefreshInterval([pdf(600)], NOW)).toBe(false);
  });

  it('follows the newest file that lacks a thumbnail', () => {
    expect(thumbnailRefreshInterval([pdf(5_000), pdf(10)], NOW)).toBe(2_000);
    expect(thumbnailRefreshInterval([pdf(5_000), pdf(10, true)], NOW)).toBe(false);
  });
});

describe('withThumbnails', () => {
  const asset = (seconds: number, has_thumbnail: boolean, name = 'a.pdf') =>
    ({ id: 'a', name, ...pdf(seconds, has_thumbnail) }) as Asset;
  const item = { id: 'link', role: 'manual', hidden_here: true, asset: asset(20, false) };

  it('takes over a generated thumbnail and leaves the rest of the item', () => {
    expect(withThumbnails([item], [asset(10, true, 'renamed.pdf')])).toEqual([
      { ...item, asset: { ...item.asset, has_thumbnail: true, updated_at: ago(10) } }
    ]);
    expect(withThumbnails([item], [asset(20, true)])[0]?.asset.has_thumbnail).toBe(true);
  });

  it('keeps the item without a thumbnail, or with one of an earlier file', () => {
    expect(withThumbnails([item], [])).toEqual([item]);
    expect(withThumbnails([item], [asset(20, false)])).toEqual([item]);
    expect(withThumbnails([item], [asset(30, true)])).toEqual([item]);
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

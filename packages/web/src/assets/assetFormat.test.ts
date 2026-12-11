import type { Asset } from '@hyllahq/api-types/assetsContract';
import { describe, expect, it } from 'vitest';
import { assetFacts, formatDuration, formatSize, normalizeTag, usageText } from './assetFormat';

const asset = (overrides: Partial<Asset>): Asset => ({
  id: 'a',
  kind: 'image',
  name: 'a.jpg',
  content_type: 'image/jpeg',
  size: 6_396_313,
  width: null,
  height: null,
  duration_ms: null,
  has_thumbnail: false,
  tags: [],
  locale_files: [],
  usage_count: 0,
  created_by: null,
  created_at: '2026-12-11T10:00:00.000Z',
  updated_at: '2026-12-11T10:00:00.000Z',
  ...overrides
});

describe('formatSize', () => {
  it.each([
    [512, '512 B'],
    [2048, '2.0 KB'],
    [6_396_313, '6.1 MB'],
    [11 * 1048576, '11 MB'],
    [3 * 1024 ** 3, '3.0 GB']
  ])('formats %d bytes', (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });
});

describe('formatDuration', () => {
  it.each([
    [42_000, '0:42'],
    [62_400, '1:02'],
    [3_725_000, '1:02:05']
  ])('formats %d ms', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe('assetFacts', () => {
  it('gives the dimensions of an image, the duration of a video or the type', () => {
    expect(assetFacts(asset({ width: 4000, height: 3000 }))).toBe('4000 × 3000 · 6.1 MB');
    expect(assetFacts(asset({ kind: 'video', duration_ms: 42_000 }))).toBe('0:42 · 6.1 MB');
    expect(assetFacts(asset({ kind: 'document', content_type: 'application/pdf' }))).toBe(
      'PDF · 6.1 MB'
    );
  });
});

describe('normalizeTag', () => {
  it('trims and lower-cases, and refuses what the server would', () => {
    expect(normalizeTag('  Moss ')).toBe('moss');
    expect(normalizeTag(' ')).toBeNull();
    expect(normalizeTag('a,b')).toBeNull();
    expect(normalizeTag('x'.repeat(51))).toBeNull();
  });
});

describe('usageText', () => {
  it.each([
    [0, 'Not used'],
    [1, 'On 1 record'],
    [14, 'On 14 records']
  ])('says %d as %s', (count, text) => {
    expect(usageText(count)).toBe(text);
  });
});

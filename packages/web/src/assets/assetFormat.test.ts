import type { Asset } from '@hyllahq/api-types/assetsContract';
import { describe, expect, it } from 'vitest';
import {
  assetFacts,
  duplicateWarning,
  formatDuration,
  formatSize,
  normalizeTag,
  rightsBadge,
  usageText
} from './assetFormat';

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
  source: 'uploaded',
  licence: 'unknown',
  licence_holder: null,
  licence_note: null,
  expires_at: null,
  duplicate_of: null,
  rights_status: 'unknown',
  locale_files: [],
  default_alt: {},
  usage_count: 0,
  created_by: null,
  created_at: '2026-12-11T10:00:00.000Z',
  dam: null,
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

describe('rightsBadge', () => {
  const badge = (overrides: Partial<Asset>) => rightsBadge(asset(overrides));

  it('says nothing about assets whose rights are in order', () => {
    expect(badge({ rights_status: 'ok' })).toBeNull();
  });

  it('flags expiring, expired and unknown rights', () => {
    expect(badge({ rights_status: 'expiring', expires_at: '2027-01-01' })).toEqual({
      text: 'Expires 1 Jan 2027',
      status: 'expiring'
    });
    expect(
      badge({ kind: 'document', rights_status: 'expiring', expires_at: '2027-01-01' })?.text
    ).toBe('Valid until 1 Jan 2027');
    expect(badge({ rights_status: 'expired' })).toEqual({
      text: 'Rights expired',
      status: 'expired'
    });
    expect(badge({ kind: 'document', rights_status: 'expired' })?.text).toBe('Expired');
    expect(badge({ rights_status: 'unknown' })).toEqual({
      text: 'Rights unknown',
      status: 'unknown'
    });
  });
});

describe('duplicateWarning', () => {
  it('says nothing about an asset that is not a duplicate', () => {
    expect(duplicateWarning(asset({ duplicate_of: null }))).toBeNull();
  });

  it('names the original, and whether it is the same file or a similar image', () => {
    expect(
      duplicateWarning(
        asset({ name: 'b.jpg', duplicate_of: { id: 'a', name: 'a.jpg', kind: 'exact' } })
      )
    ).toEqual({ title: 'b.jpg may be a duplicate', description: 'It is the same file as a.jpg.' });
    expect(
      duplicateWarning(
        asset({ name: 'b.jpg', duplicate_of: { id: 'a', name: 'a.jpg', kind: 'near' } })
      )?.description
    ).toBe('It looks like a.jpg.');
  });
});

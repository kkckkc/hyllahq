import { describe, expect, it } from 'vitest';
import { deliveryFiles } from './deliveryRunText';

const none = { assets_uploaded: 0, assets_bytes: 0, assets_skipped: 0, assets_failed: 0 };

describe('deliveryFiles', () => {
  it('tells what became of the files, and nothing when there were none', () => {
    expect(deliveryFiles(none)).toBeNull();
    expect(
      deliveryFiles({
        assets_uploaded: 12,
        assets_bytes: 34 * 1024 * 1024,
        assets_skipped: 100,
        assets_failed: 1
      })
    ).toBe('12 files uploaded (34 MB), 100 already there, 1 failed');
    expect(deliveryFiles({ ...none, assets_skipped: 2 })).toBe('2 already there');
  });
});

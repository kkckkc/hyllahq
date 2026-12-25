import type { AssetRequirement } from '@hyllahq/api-types/requirementsContract';
import { describe, expect, it } from 'vitest';
import { assetRequirementsChanged, assetSettingOf, setAsset } from './assetRequirementsDraft';

const gallery: AssetRequirement = {
  channel: 'web',
  role_code: 'gallery',
  kind: 'image',
  min_count: 2,
  blocking: false
};
const report: AssetRequirement = { ...gallery, role_code: 'test_report', kind: 'document' };
const key = { channel: 'web', role_code: 'gallery', kind: 'image' } as const;

describe('assetSettingOf', () => {
  it('is the stricter of what is required here and inherited', () => {
    expect(assetSettingOf([], [], key)).toBeNull();
    expect(assetSettingOf([gallery], [{ ...gallery, min_count: 1, blocking: true }], key)).toEqual({
      min_count: 2,
      blocking: true
    });
  });

  it('tells the kinds of a role apart', () => {
    expect(assetSettingOf([gallery], [], { ...key, kind: 'document' })).toBeNull();
  });
});

describe('setAsset', () => {
  it('adds, changes in place and removes', () => {
    expect(setAsset([], [], key, { min_count: 2, blocking: false })).toEqual([gallery]);
    expect(setAsset([gallery, report], [], key, { min_count: 3, blocking: true })).toEqual([
      { ...gallery, min_count: 3, blocking: true },
      report
    ]);
    expect(setAsset([gallery, report], [], key, null)).toEqual([report]);
  });

  it('keeps nothing that is the same as what is inherited', () => {
    const inherited = [gallery];
    const tightened = setAsset([], inherited, key, { min_count: 3, blocking: false });
    expect(tightened).toEqual([{ ...gallery, min_count: 3 }]);
    expect(setAsset(tightened, inherited, key, { min_count: 2, blocking: false })).toEqual([]);
  });
});

describe('assetRequirementsChanged', () => {
  it('is only changed by a draft that differs from what is saved', () => {
    expect(assetRequirementsChanged(null, [gallery])).toBe(false);
    expect(assetRequirementsChanged([report, gallery], [gallery, report])).toBe(false);
    expect(assetRequirementsChanged([gallery], [report])).toBe(true);
    expect(assetRequirementsChanged([], [gallery])).toBe(true);
    expect(assetRequirementsChanged([{ ...gallery, blocking: true }], [gallery])).toBe(true);
    expect(assetRequirementsChanged([{ ...gallery, min_count: 1 }], [gallery])).toBe(true);
  });
});

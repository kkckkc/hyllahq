import type { AssetRule } from '@hyllahq/api-types/assetDeliveryContract';
import { describe, expect, it } from 'vitest';
import { type CountedAsset, evaluateRules } from './channelAssetRules';

const image = (id: string, role = 'main'): CountedAsset => ({ asset_id: id, kind: 'image', role });
const doc = (id: string, role = 'safety_information'): CountedAsset => ({
  asset_id: id,
  kind: 'document',
  role
});
const rule = (overrides: Partial<AssetRule>): AssetRule => ({
  id: 'r',
  type: 'min_count',
  role: null,
  count: null,
  ...overrides
});
const passed = (rules: AssetRule[], assets: CountedAsset[], white = new Map<string, boolean>()) =>
  evaluateRules(rules, assets, white).map(result => result.passed);

describe('evaluateRules', () => {
  it('fails no_images when any image is delivered, in any role', () => {
    const rules = [rule({ type: 'no_images' })];
    expect(passed(rules, [image('a', 'gallery')])).toEqual([false]);
    expect(passed(rules, [doc('d')])).toEqual([true]);
    expect(passed(rules, [])).toEqual([true]);
  });

  it('limits no_images to a role when one is given', () => {
    const rules = [rule({ type: 'no_images', role: 'main' })];
    expect(passed(rules, [image('a', 'gallery')])).toEqual([true]);
    expect(passed(rules, [image('a', 'main')])).toEqual([false]);
  });

  it('counts assets of a role for min_count and max_count', () => {
    const assets = [image('a', 'gallery'), image('b', 'gallery'), doc('d')];
    expect(passed([rule({ role: 'gallery', count: 2 })], assets)).toEqual([true]);
    expect(passed([rule({ role: 'gallery', count: 3 })], assets)).toEqual([false]);
    expect(passed([rule({ type: 'max_count', role: 'gallery', count: 1 })], assets)).toEqual([
      false
    ]);
    expect(passed([rule({ type: 'max_count', role: 'gallery', count: 2 })], assets)).toEqual([
      true
    ]);
  });

  it('requires a white background, and not yet checked images do not pass', () => {
    const rules = [rule({ type: 'white_background', role: 'main' })];
    expect(passed(rules, [image('a')], new Map([['a', true]]))).toEqual([true]);
    expect(passed(rules, [image('a')], new Map([['a', false]]))).toEqual([false]);
    expect(passed(rules, [image('a')])).toEqual([false]);
    expect(passed(rules, [])).toEqual([true]);
  });

  it('describes why a rule fails', () => {
    const [result] = evaluateRules([rule({ type: 'no_images' })], [image('a')], new Map());
    expect(result?.message).toBe('1 image in any role, but none are allowed');
  });
});

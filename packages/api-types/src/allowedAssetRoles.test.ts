import { describe, expect, it } from 'vitest';
import { allowsLink, narrowRoles } from './allowedAssetRoles';
import type { AssetKind } from './assetsContract';

const roles: { code: string; kinds: AssetKind[] }[] = [
  { code: 'main', kinds: ['image'] },
  { code: 'size_chart', kinds: ['document', 'image'] }
];

describe('narrowRoles', () => {
  it('allows every role for null and none for an empty list', () => {
    expect(narrowRoles(roles, null)).toEqual(roles);
    expect(narrowRoles(roles, [])).toEqual([]);
  });

  it('keeps the roles named, with the kinds both take', () => {
    const narrowed = narrowRoles(roles, [
      { role: 'size_chart', kinds: ['image', 'video'] },
      { role: 'gone', kinds: null }
    ]);
    expect(narrowed).toEqual([{ code: 'size_chart', kinds: ['image'] }]);
    expect(allowsLink(narrowed, 'size_chart', 'image')).toBe(true);
    expect(allowsLink(narrowed, 'size_chart', 'document')).toBe(false);
    expect(allowsLink(narrowed, 'main', 'image')).toBe(false);
    expect(narrowRoles(roles, [{ role: 'main', kinds: ['video'] }])).toEqual([]);
  });
});

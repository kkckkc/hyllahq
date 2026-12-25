import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import { describe, expect, it } from 'vitest';
import { acceptsKind, assetRolesChanged, toggleRoleKind } from './typeAssetRolesDraft';

const main = { code: 'main', kinds: ['image'] } as AssetRole;
const chart = { code: 'size_chart', kinds: ['document', 'image'] } as AssetRole;
const roles = [main, chart];
const everyRole = (list: readonly AssetRole[]) =>
  list.map(({ code }) => ({ role: code, kinds: null }));

describe('toggleRoleKind', () => {
  it('narrows a role, drops it without kinds, and accepts it whole again', () => {
    const start = everyRole(roles);
    const narrowed = toggleRoleKind(start, chart, 'image');
    expect(narrowed).toEqual([
      { role: 'main', kinds: null },
      { role: 'size_chart', kinds: ['document'] }
    ]);
    expect(acceptsKind(narrowed, chart, 'image')).toBe(false);
    expect(toggleRoleKind(narrowed, chart, 'image')).toEqual(start);
    expect(toggleRoleKind(narrowed, chart, 'document')).toEqual([{ role: 'main', kinds: null }]);
    expect(toggleRoleKind([], chart, 'document')).toEqual([
      { role: 'size_chart', kinds: ['document'] }
    ]);
  });
});

describe('assetRolesChanged', () => {
  it('looks past the order, and sees what is left out', () => {
    expect(assetRolesChanged(undefined, everyRole(roles), roles)).toBe(false);
    expect(assetRolesChanged(everyRole([chart, main]), everyRole(roles), roles)).toBe(false);
    expect(assetRolesChanged([], everyRole(roles), roles)).toBe(true);
  });
});

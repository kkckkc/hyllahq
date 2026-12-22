import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import { describe, expect, it } from 'vitest';
import { acceptsKind, assetRolesChanged, everyRole, toggleRoleKind } from './typeAssetRolesDraft';

const main = { code: 'main', kinds: ['image'] } as AssetRole;
const chart = { code: 'size_chart', kinds: ['document', 'image'] } as AssetRole;
const roles = [main, chart];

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
  it('tells every role from a list of them, and looks past the order', () => {
    expect(assetRolesChanged(undefined, null, roles)).toBe(false);
    expect(assetRolesChanged(null, null, roles)).toBe(false);
    expect(assetRolesChanged(everyRole(roles), null, roles)).toBe(true);
    expect(assetRolesChanged(everyRole([chart, main]), everyRole(roles), roles)).toBe(false);
    expect(assetRolesChanged([], everyRole(roles), roles)).toBe(true);
  });
});

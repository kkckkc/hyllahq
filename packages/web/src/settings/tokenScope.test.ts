import type { Access } from '@hyllahq/api-types/permissions';
import { describe, expect, it } from 'vitest';
import { noLimit } from '../members/limits';
import { accountAccess, mayHold, reachOf } from './tokenScope';

const roles = [
  { id: 'viewer', capabilities: ['workspace.view' as const, 'data.view' as const] },
  { id: 'schema', capabilities: ['workspace.view' as const, 'schema.edit' as const] }
];
const limit = (catalogs: string[]) => ({ ...noLimit, catalogs });
const scopedViewer = { role: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] };

describe('accountAccess', () => {
  it('keeps the limits of scoped roles', () => {
    const access = accountAccess({ roles: ['schema'], scoped_roles: [scopedViewer] }, roles);
    expect(access.grants).toEqual([
      { capabilities: ['workspace.view', 'schema.edit'] },
      { capabilities: ['workspace.view', 'data.view'], scope: { catalogs: ['sweden'] } }
    ]);
  });
});

describe('mayHold', () => {
  const scopedOnly = accountAccess({ roles: [], scoped_roles: [scopedViewer] }, roles);

  it('needs a limit that a scoped owner covers', () => {
    expect(mayHold(scopedOnly, 'workspace.view', noLimit)).toBe(false);
    expect(mayHold(scopedOnly, 'data.view', noLimit)).toBe(false);
    expect(mayHold(scopedOnly, 'data.view', limit(['sweden']))).toBe(true);
    expect(mayHold(scopedOnly, 'data.view', limit(['denmark']))).toBe(false);
    expect(mayHold(scopedOnly, 'data.view', limit(['sweden', 'denmark']))).toBe(false);
  });

  it('limits only access to records', () => {
    const admin: Access = {
      isAdmin: false,
      grants: [{ capabilities: ['workspace.view', 'data.view', 'schema.edit'] }]
    };
    expect(mayHold(admin, 'schema.edit', noLimit)).toBe(true);
    expect(mayHold(admin, 'schema.edit', limit(['sweden']))).toBe(false);
    expect(mayHold(admin, 'data.view', limit(['sweden']))).toBe(true);
  });
});

describe('reachOf', () => {
  it('is what the record grants reach', () => {
    const access = accountAccess({ roles: ['schema'], scoped_roles: [scopedViewer] }, roles);
    expect(reachOf(access)).toEqual({
      catalogs: ['sweden'],
      locales: 'all',
      attribute_groups: 'all'
    });
    expect(reachOf(accountAccess({ roles: ['viewer'], scoped_roles: [] }, roles)).catalogs).toBe(
      'all'
    );
  });
});

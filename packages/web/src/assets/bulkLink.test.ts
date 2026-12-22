import type { AssetRole, FileMatchResult } from '@hyllahq/api-types/assetLinksContract';
import { describe, expect, it } from 'vitest';
import { type BulkRow, bulkProblems, linkOrder } from './bulkLink';

const roles = [
  { code: 'main_image', kinds: ['image'], single: true },
  { code: 'gallery', kinds: ['image'], single: false }
] as AssetRole[];

const row = (name: string, match: Partial<FileMatchResult> = {}): BulkRow => ({
  match: {
    name,
    identifier: 'SKU1',
    entity_id: 'e1',
    entity_type_id: 't1',
    title: 'One',
    role: 'gallery',
    order: 0,
    status: 'ok',
    ...match
  },
  kind: 'image',
  role: match.role === undefined ? 'gallery' : match.role,
  selected: true
});

describe('bulkProblems', () => {
  it('goes by the roles that the record accepts', () => {
    const files = [row('a'), row('b', { entity_type_id: 't2' }), row('c', { role: 'unknown' })];
    expect(
      bulkProblems(files, roles, ({ match }) =>
        match.entity_type_id === 't2' ? roles.slice(0, 1) : roles
      )
    ).toEqual([null, 'role_not_allowed', 'choose_role']);
  });

  it('asks for a role and a record', () => {
    expect(
      bulkProblems(
        [
          row('a.jpg'),
          row('b.jpg', { role: null, status: 'no_role' }),
          row('c.jpg', { entity_id: null, status: 'unknown_record' })
        ],
        roles
      )
    ).toEqual([null, 'choose_role', 'unknown_record']);
  });

  it('lets one file per record take a single role', () => {
    const rows = [row('b.jpg', { role: 'main_image' }), row('a.jpg', { role: 'main_image' })];
    expect(bulkProblems(rows, roles)).toEqual(['single_role_taken', null]);
  });
});

describe('linkOrder', () => {
  it('orders the files of a role by their number', () => {
    expect(linkOrder([row('a-2.jpg', { order: 2 }), row('b-1.jpg', { order: 1 })])).toEqual([1, 0]);
  });
});

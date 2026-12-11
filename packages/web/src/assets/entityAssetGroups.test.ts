import type { AssetRole, EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import { describe, expect, it } from 'vitest';
import {
  defaultRole,
  kindOfFile,
  movedWithinRole,
  rolesFor,
  sectionsOf,
  stateOf,
  summaryOf
} from './entityAssetGroups';

const item = (id: string, overrides: Partial<EntityAsset> = {}): EntityAsset => ({
  id,
  entity_id: 'colour',
  asset: {
    id: `asset-${id}`,
    kind: 'image',
    name: `${id}.jpg`,
    content_type: 'image/jpeg',
    size: 1,
    width: null,
    height: null,
    duration_ms: null,
    has_thumbnail: false,
    tags: [],
    usage_count: 1,
    created_by: null,
    created_at: '2026-12-11T10:00:00.000Z',
    updated_at: '2026-12-11T10:00:00.000Z'
  },
  role: 'gallery',
  sort_order: 0,
  depth: 0,
  inherited: false,
  hidden_here: false,
  hidden_above: false,
  effective: true,
  ...overrides
});

const withKind = (id: string, kind: 'video' | 'document', overrides: Partial<EntityAsset> = {}) => {
  const base = item(id, overrides);
  return { ...base, asset: { ...base.asset, kind } };
};

const role = (code: string, overrides: Partial<AssetRole> = {}): AssetRole => ({
  workspace: 'default',
  code,
  label: code,
  kinds: ['image'],
  single: false,
  demote_to: null,
  sort_order: 0,
  created_at: '2026-12-11T10:00:00.000Z',
  ...overrides
});

describe('sectionsOf', () => {
  it('groups by kind and splits own from inherited', () => {
    const sections = sectionsOf([
      item('a'),
      item('b', { inherited: true, depth: 1 }),
      withKind('v', 'video'),
      withKind('d', 'document', { inherited: true, depth: 1 })
    ]);
    expect(sections.map(s => [s.kind, s.own.length, s.inherited.length])).toEqual([
      ['image', 1, 1],
      ['video', 1, 0],
      ['document', 0, 1]
    ]);
  });
});

describe('stateOf', () => {
  it.each([
    [{}, 'own'],
    [{ inherited: true }, 'inherited'],
    [{ inherited: true, hidden_here: true, effective: false }, 'hidden-here'],
    [{ inherited: true, hidden_above: true, effective: false }, 'hidden-above'],
    [{ inherited: true, hidden_here: true, hidden_above: true, effective: false }, 'hidden-above'],
    [{ inherited: true, effective: false }, 'outranked']
  ] as const)('reads %j as %s', (overrides, state) => {
    expect(stateOf(item('a', overrides))).toBe(state);
  });
});

describe('movedWithinRole', () => {
  const links = [
    item('a', { sort_order: 0 }),
    item('b', { sort_order: 1 }),
    item('c', { sort_order: 2 }),
    item('d', { role: 'detail', sort_order: 0 }),
    item('e', { inherited: true, sort_order: 0 })
  ];

  it('swaps a link with its neighbour in the same role', () => {
    expect(movedWithinRole(links, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedWithinRole(links, 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('does not move past the ends, and moves only own links', () => {
    expect(movedWithinRole(links, 'a', -1)).toBeNull();
    expect(movedWithinRole(links, 'c', 1)).toBeNull();
    expect(movedWithinRole(links, 'd', 1)).toBeNull();
    expect(movedWithinRole(links, 'e', 1)).toBeNull();
    expect(movedWithinRole(links, 'nope', 1)).toBeNull();
  });
});

describe('summaryOf', () => {
  it('puts the main image first and leaves out what is hidden or outranked', () => {
    const summary = summaryOf([
      item('g1'),
      item('m', { role: 'main' }),
      item('hidden', { effective: false, hidden_here: true, inherited: true }),
      item('old', { role: 'main', effective: false, inherited: true }),
      withKind('v', 'video'),
      withKind('d', 'document')
    ]);
    expect(summary.main?.id).toBe('m');
    expect(summary.images.map(i => i.id)).toEqual(['m', 'g1']);
    expect(summary.videos.map(i => i.id)).toEqual(['v']);
    expect(summary.documents.map(i => i.id)).toEqual(['d']);
  });

  it('has no main image when the record has none', () => {
    expect(summaryOf([item('g1')]).main).toBeNull();
  });
});

describe('files and roles', () => {
  it('reads the kind of a file from its type, or else its extension', () => {
    expect(kindOfFile({ name: 'a.bin', type: 'image/png' })).toBe('image');
    expect(kindOfFile({ name: 'Teaser.MP4', type: '' })).toBe('video');
    expect(kindOfFile({ name: 'sizes.pdf', type: 'application/octet-stream' })).toBe('document');
    expect(kindOfFile({ name: 'notes.txt', type: 'text/plain' })).toBeNull();
  });

  it('offers the roles that take a kind, and starts in one that is not single', () => {
    const roles = [
      role('main', { single: true }),
      role('gallery'),
      role('product_video', { kinds: ['video'] })
    ];
    expect(rolesFor(roles, 'image').map(r => r.code)).toEqual(['main', 'gallery']);
    expect(rolesFor(roles, null)).toEqual([]);
    expect(defaultRole(roles, 'image')).toBe('gallery');
    expect(defaultRole(roles, 'video')).toBe('product_video');
    expect(defaultRole(roles, 'document')).toBeNull();
    expect(defaultRole([role('main', { single: true })], 'image')).toBe('main');
  });
});

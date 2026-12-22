import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';
import { describe, expect, it } from 'vitest';
import { deletableAssets, unlinkedAssets } from './unusedAssets';

const dam = {
  connector: 'dam',
  label: 'DAM',
  external_id: '1',
  synced_at: '2026-01-01T00:00:00.000Z',
  missing: false,
  error: null
};
const asset = (id: string, changes: Partial<Asset> = {}) =>
  ({ id, name: id, usage_count: 0, dam: null, ...changes }) as Asset;
const link = (id: string, linked: Asset) => ({ id, asset: linked }) as EntityAsset;
const unlink = (id: string): StructuralChange => ({
  kind: 'asset.unlink',
  entity_id: 'record',
  link_id: id
});
const idsOf = (assets: Asset[]) => assets.map(item => item.id);

describe('unlinkedAssets', () => {
  it('finds the assets of the saved links that are unlinked', () => {
    const links = [link('l1', asset('a')), link('l2', asset('b'))];
    expect(idsOf(unlinkedAssets([unlink('l1')], links))).toEqual(['a']);
    expect(
      unlinkedAssets(
        [{ kind: 'asset.move', entity_id: 'record', link_id: 'l1', role: 'gallery' }],
        links
      )
    ).toEqual([]);
  });

  it('leaves out links that were never saved', () => {
    expect(unlinkedAssets([unlink('staged')], [link('l1', asset('a'))])).toEqual([]);
  });

  it('names an asset once when several of its links go', () => {
    const links = [link('l1', asset('a')), link('l2', asset('a'))];
    expect(idsOf(unlinkedAssets([unlink('l1'), unlink('l2')], links))).toEqual(['a']);
  });

  it('leaves out assets linked from a DAM', () => {
    expect(unlinkedAssets([unlink('l1')], [link('l1', asset('a', { dam }))])).toEqual([]);
  });
});

describe('deletableAssets', () => {
  it('keeps only assets without links that are not from a DAM', () => {
    expect(
      idsOf(deletableAssets([asset('a'), asset('b', { usage_count: 1 }), asset('c', { dam })]))
    ).toEqual(['a']);
  });
});

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetDb } from '../../domain/assets/db/assetsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`assets repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: `user_${userId.slice(0, 8)}`,
        email: null,
        display_name: 'Anna',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: at(0),
        updated_at: at(0)
      });
      await db.workspaces.createWorkspace({
        id: 'hemma',
        name: 'Hemma',
        created_at: at(0)
      });
    });

    afterEach(() => dispose());

    const newAsset = (overrides: Partial<AssetDb> = {}): AssetDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      kind: 'image',
      name: 'moss_front.jpg',
      content_type: 'image/jpeg',
      size: 1000,
      sha256: 'a'.repeat(64),
      file_key: randomUUID(),
      width: 4000,
      height: 3000,
      duration_ms: null,
      has_thumbnail: true,
      tags: [],
      source: 'uploaded',
      licence: 'unknown',
      licence_holder: null,
      licence_note: null,
      expires_at: null,
      phash: null,
      duplicate_of: null,
      duplicate_kind: null,
      duplicate_dismissed: false,
      created_by: userId,
      updated_by: userId,
      created_at: at(1),
      updated_at: at(1),
      ...overrides
    });

    const names = (items: AssetDb[]) => items.map(item => item.name);

    it('keeps the DAM link of an asset and drops it with the asset', async () => {
      const asset = newAsset();
      await db.assets.createAsset(asset);
      expect((await db.assets.getAsset('default', asset.id))!.dam).toBeNull();

      const link = {
        workspace_id: 'default',
        asset_id: asset.id,
        connector: 'test.dam',
        external_id: 'front',
        revision: '1',
        dam_tags: ['packshot'],
        synced_at: at(2),
        missing: false,
        received: false,
        error: null
      };
      await db.assets.putDamLink(link);
      expect((await db.assets.getAsset('default', asset.id))!.dam).toEqual(link);
      const changed = { ...link, revision: '2', missing: true, received: true, error: 'down' };
      await db.assets.putDamLink(changed);
      expect(await db.assets.findDamLink('default', 'test.dam', 'front')).toEqual(changed);
      expect(await db.assets.findDamLink('default', 'test.dam', 'back')).toBeNull();
      expect(await db.assets.listDamLinks('default')).toEqual([changed]);
      expect(await db.assets.listDamLinks('hemma')).toEqual([]);

      await db.assets.deleteAsset('default', asset.id);
      expect(await db.assets.listDamLinks('default')).toEqual([]);
    });

    it('creates and reads an asset with its tags and uploader', async () => {
      const asset = newAsset({
        tags: ['studio', 'front'],
        size: 3_000_000_000
      });
      await db.assets.createAsset(asset);

      expect(await db.assets.getAsset('default', asset.id)).toEqual({
        ...asset,
        tags: ['front', 'studio'],
        created_by_name: 'Anna',
        duplicate_of_name: null,
        usage_count: 0,
        dam: null
      });
      expect(await db.assets.getAsset('hemma', asset.id)).toBeNull();
    });

    it('reads several assets of a workspace', async () => {
      const [a, b] = [newAsset({ name: 'a' }), newAsset({ name: 'b' })];
      const elsewhere = newAsset({ workspace_id: 'hemma' });
      for (const asset of [a, b, elsewhere]) await db.assets.createAsset(asset);
      const found = await db.assets.getAssets('default', [a.id, b.id, elsewhere.id, 'unknown']);
      expect(names(found).toSorted()).toEqual(['a', 'b']);
      expect(await db.assets.getAssets('default', [])).toEqual([]);
    });

    it('lists by recency or size, with paging and a total', async () => {
      await db.assets.createAsset(newAsset({ name: 'a', size: 10, created_at: at(1) }));
      await db.assets.createAsset(newAsset({ name: 'b', size: 30, created_at: at(2) }));
      await db.assets.createAsset(newAsset({ name: 'c', size: 20, created_at: at(3) }));
      await db.assets.createAsset(newAsset({ name: 'other', workspace_id: 'hemma' }));
      const base = { workspaceId: 'default', limit: 10, offset: 0 } as const;

      const recent = await db.assets.listAssets({ ...base, sort: 'recent' });
      expect(names(recent.items)).toEqual(['c', 'b', 'a']);
      expect(recent.total).toBe(3);
      expect(names((await db.assets.listAssets({ ...base, sort: 'largest' })).items)).toEqual([
        'b',
        'c',
        'a'
      ]);
      const page = await db.assets.listAssets({
        ...base,
        sort: 'recent',
        limit: 1,
        offset: 1
      });
      expect(names(page.items)).toEqual(['b']);
      expect(page.total).toBe(3);
    });

    it('filters on kind, every tag given, and part of the name', async () => {
      await db.assets.createAsset(newAsset({ name: 'Moss_Front.jpg', tags: ['moss', 'front'] }));
      await db.assets.createAsset(newAsset({ name: 'moss_back.jpg', tags: ['moss'] }));
      await db.assets.createAsset(
        newAsset({
          name: 'teaser.mp4',
          kind: 'video',
          content_type: 'video/mp4'
        })
      );
      await db.assets.createAsset(newAsset({ name: '100%_off.pdf', kind: 'document' }));
      const list = async (filter: object) =>
        names(
          (
            await db.assets.listAssets({
              workspaceId: 'default',
              sort: 'largest',
              limit: 10,
              offset: 0,
              ...filter
            })
          ).items
        ).sort();

      expect(await list({ kind: 'video' })).toEqual(['teaser.mp4']);
      expect(await list({ tags: ['moss'] })).toEqual(['Moss_Front.jpg', 'moss_back.jpg']);
      expect(await list({ tags: ['moss', 'front'] })).toEqual(['Moss_Front.jpg']);
      expect(await list({ tags: ['front', 'front', 'moss'] })).toEqual(['Moss_Front.jpg']);
      expect(await list({ search: 'MOSS_' })).toEqual(['Moss_Front.jpg', 'moss_back.jpg']);
      expect(await list({ search: '%' })).toEqual(['100%_off.pdf']);
      expect(await list({ search: '_f' })).toEqual(['Moss_Front.jpg']);
      expect(await list({ kind: 'image', tags: ['moss'], search: 'back' })).toEqual([
        'moss_back.jpg'
      ]);
    });

    it('updates the fields and replaces the tags', async () => {
      const asset = newAsset({ tags: ['old', 'kept'] });
      await db.assets.createAsset(asset);
      const updated: AssetDb = {
        ...asset,
        name: 'renamed.png',
        content_type: 'image/png',
        size: 5,
        file_key: randomUUID(),
        width: 10,
        height: 20,
        has_thumbnail: false,
        tags: ['kept', 'new'],
        updated_at: at(5)
      };

      expect(await db.assets.updateAsset(updated)).toBe(true);
      expect(await db.assets.getAsset('default', asset.id)).toEqual({
        ...updated,
        created_by_name: 'Anna',
        duplicate_of_name: null,
        usage_count: 0,
        dam: null
      });
      expect(await db.assets.updateAsset({ ...updated, workspace_id: 'hemma' })).toBe(false);
      expect(await db.assets.updateAsset({ ...updated, id: randomUUID() })).toBe(false);
    });

    it('publishes the current file thumbnail once and preserves it across metadata edits', async () => {
      const asset = newAsset({
        kind: 'document',
        content_type: 'application/pdf',
        has_thumbnail: false
      });
      await db.assets.createAsset(asset);
      expect(await db.assets.markThumbnailAvailable('hemma', asset.id, asset.file_key)).toBe(false);
      expect(await db.assets.markThumbnailAvailable('default', asset.id, 'old-key')).toBe(false);
      expect(await db.assets.markThumbnailAvailable('default', asset.id, asset.file_key)).toBe(
        true
      );
      expect(await db.assets.markThumbnailAvailable('default', asset.id, asset.file_key)).toBe(
        false
      );
      await db.assets.updateAsset({ ...asset, name: 'renamed.pdf' });
      expect(await db.assets.getAsset('default', asset.id)).toMatchObject({
        has_thumbnail: true,
        name: 'renamed.pdf'
      });
      await db.assets.updateAsset({ ...asset, file_key: randomUUID() });
      expect(await db.assets.getAsset('default', asset.id)).toMatchObject({ has_thumbnail: false });
    });

    it('keeps source, licence and expiry, and lists assets by when they expire', async () => {
      const soon = newAsset({
        name: 'soon.jpg',
        licence: 'licensed',
        licence_holder: 'Studio Nord',
        licence_note: 'Print only',
        source: 'external_dam',
        expires_at: '2026-12-20'
      });
      const later = newAsset({ name: 'later.jpg', expires_at: '2027-03-01' });
      const gone = newAsset({ name: 'gone.jpg', expires_at: '2026-12-01' });
      await db.assets.createAsset(soon);
      await db.assets.createAsset(later);
      await db.assets.createAsset(gone);
      await db.assets.createAsset(newAsset({ name: 'never.jpg' }));
      await db.assets.createAsset(newAsset({ workspace_id: 'hemma', expires_at: '2026-12-20' }));

      expect(await db.assets.getAsset('default', soon.id)).toMatchObject({
        source: 'external_dam',
        licence: 'licensed',
        licence_holder: 'Studio Nord',
        licence_note: 'Print only',
        expires_at: '2026-12-20'
      });
      const between = async (from: string | null, to: string) =>
        names(await db.assets.listAssetsExpiringBetween('default', from, to));
      expect(await between('2026-12-12', '2027-01-11')).toEqual(['soon.jpg']);
      expect(await between('2026-12-20', '2026-12-20')).toEqual(['soon.jpg']);
      expect(await between(null, '2026-12-31')).toEqual(['gone.jpg', 'soon.jpg']);

      const base = { workspaceId: 'default', limit: 10, offset: 0, sort: 'recent' } as const;
      const rights = (filter: 'expiring' | 'expired' | 'unknown') => ({
        filter,
        today: '2026-12-12',
        warnUntil: '2027-01-11'
      });
      const list = async (filter: 'expiring' | 'expired' | 'unknown') =>
        names((await db.assets.listAssets({ ...base, rights: rights(filter) })).items).sort();
      expect(await list('expiring')).toEqual(['soon.jpg']);
      expect(await list('expired')).toEqual(['gone.jpg']);
      // Only an unknown licence with nothing that has lapsed or is about to
      expect(await list('unknown')).toEqual(['later.jpg', 'never.jpg']);
    });

    it('finds assets with the same content and images with a hash', async () => {
      const first = newAsset({
        name: 'first.jpg',
        sha256: 'b'.repeat(64),
        phash: '00ff00ff00ff00ff'
      });
      const second = newAsset({ name: 'second.jpg', sha256: 'c'.repeat(64), created_at: at(2) });
      await db.assets.createAsset(first);
      await db.assets.createAsset(second);
      await db.assets.createAsset(newAsset({ workspace_id: 'hemma', sha256: 'b'.repeat(64) }));

      expect(await db.assets.findAssetBySha256('default', 'b'.repeat(64), null)).toEqual({
        id: first.id,
        name: 'first.jpg'
      });
      expect(await db.assets.findAssetBySha256('default', 'b'.repeat(64), first.id)).toBeNull();
      expect(await db.assets.listPhashes('default', null)).toEqual([
        { id: first.id, name: 'first.jpg', phash: '00ff00ff00ff00ff' }
      ]);
      expect(await db.assets.listPhashes('default', first.id)).toEqual([]);
      expect(names((await db.assets.listImagesWithoutPhash('default', 10)) as AssetDb[])).toEqual([
        'second.jpg'
      ]);
    });

    it('flags duplicates, lists and counts them, and dismisses them', async () => {
      const original = newAsset({ name: 'original.jpg' });
      const copy = newAsset({ name: 'copy.jpg', created_at: at(2) });
      await db.assets.createAsset(original);
      await db.assets.createAsset(copy);
      await db.assets.setDuplicateInfo('default', copy.id, {
        phash: 'ff00ff00ff00ff00',
        duplicate_of: original.id,
        duplicate_kind: 'near'
      });

      expect(await db.assets.getAsset('default', copy.id)).toMatchObject({
        phash: 'ff00ff00ff00ff00',
        duplicate_of: original.id,
        duplicate_of_name: 'original.jpg',
        duplicate_kind: 'near',
        duplicate_dismissed: false
      });
      const base = { workspaceId: 'default', sort: 'recent' as const, limit: 10, offset: 0 };
      expect(
        names((await db.assets.listAssets({ ...base, possibleDuplicates: true })).items)
      ).toEqual(['copy.jpg']);
      expect(await db.assets.countAssets('default')).toEqual({ unused: 2, possibleDuplicates: 1 });

      expect(await db.assets.dismissDuplicate('default', copy.id)).toBe(true);
      expect(await db.assets.dismissDuplicate('hemma', copy.id)).toBe(false);
      expect(await db.assets.getAsset('default', copy.id)).toMatchObject({
        duplicate_of: null,
        duplicate_kind: null,
        duplicate_dismissed: true
      });
      expect(await db.assets.countAssets('default')).toEqual({ unused: 2, possibleDuplicates: 0 });
    });

    it('clears the duplicate flag when the original is deleted', async () => {
      const original = newAsset({ name: 'original.jpg' });
      const copy = newAsset({
        name: 'copy.jpg',
        duplicate_of: original.id,
        duplicate_kind: 'exact'
      });
      await db.assets.createAsset(original);
      await db.assets.createAsset(copy);

      await db.assets.deleteAsset('default', original.id);

      expect(await db.assets.getAsset('default', copy.id)).toMatchObject({
        duplicate_of: null,
        duplicate_of_name: null
      });
    });

    it('deletes only assets without links, in bulk', async () => {
      const unused = newAsset({ name: 'unused.jpg' });
      const other = newAsset({ name: 'other.jpg' });
      await db.assets.createAsset(unused);
      await db.assets.createAsset(other);

      const deleted = await db.assets.deleteUnusedAssets('default', [unused.id, unused.id, 'nope']);

      expect(deleted.map(asset => asset.id)).toEqual([unused.id]);
      expect(await db.assets.getAsset('default', unused.id)).toBeNull();
      expect(await db.assets.getAsset('default', other.id)).not.toBeNull();
      expect(await db.assets.deleteUnusedAssets('hemma', [other.id])).toEqual([]);
    });

    it('counts the tags of the workspace', async () => {
      await db.assets.createAsset(newAsset({ tags: ['moss', 'front'] }));
      await db.assets.createAsset(newAsset({ tags: ['moss'] }));
      await db.assets.createAsset(newAsset({ workspace_id: 'hemma', tags: ['moss', 'other'] }));

      expect(await db.assets.listTags('default')).toEqual([
        { tag: 'front', count: 1 },
        { tag: 'moss', count: 2 }
      ]);
    });

    it('deletes an asset with its tags and returns it', async () => {
      const asset = newAsset({ tags: ['moss'] });
      await db.assets.createAsset(asset);

      expect(await db.assets.deleteAsset('hemma', asset.id)).toBeNull();
      expect(await db.assets.deleteAsset('default', asset.id)).toEqual(asset);
      expect(await db.assets.getAsset('default', asset.id)).toBeNull();
      expect(await db.assets.listTags('default')).toEqual([]);
      expect(await db.assets.deleteAsset('default', asset.id)).toBeNull();
    });
  });
}

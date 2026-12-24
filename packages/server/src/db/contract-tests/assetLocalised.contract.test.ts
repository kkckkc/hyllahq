import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetLinkDb } from '../../domain/assets/db/assetLinksDatabase';
import type { AssetDb, AssetLocaleFileDb } from '../../domain/assets/db/assetsDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

const locale = (code: string) => ({
  workspace_id: 'default',
  code,
  label: code,
  fallback_code: null,
  enabled: true,
  created_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`localised asset metadata (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const entityTypeId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      entityId = randomUUID();
      await db.entities.createEntity({
        id: entityId,
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      });
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE'));
    });

    afterEach(() => dispose());

    const asset = async (kind: AssetDb['kind'] = 'image') => {
      const row: AssetDb = {
        id: randomUUID(),
        workspace_id: 'default',
        kind,
        name: `file.${kind}`,
        content_type:
          kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf',
        size: 1000,
        sha256: 'a'.repeat(64),
        file_key: randomUUID(),
        width: null,
        height: null,
        duration_ms: null,
        has_thumbnail: false,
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
        created_by: null,
        updated_by: null,
        created_at: now,
        updated_at: now
      };
      await db.assets.createAsset(row);
      return row;
    };

    const link = async (assetId: string, recordId = entityId) => {
      const row: AssetLinkDb = {
        workspace_id: 'default',
        id: randomUUID(),
        entity_id: recordId,
        asset_id: assetId,
        role_code: 'gallery',
        sort_order: 0,
        created_by: null,
        created_at: now
      };
      await db.assetLinks.createLink(row);
      return row;
    };

    const alt = (linkId: string, code: string, text: string) => ({
      workspace_id: 'default',
      link_id: linkId,
      locale: code,
      text,
      updated_by: null,
      updated_at: now
    });

    const file = (assetId: string, purpose: 'caption' | 'version', code: string) => {
      const row: AssetLocaleFileDb = {
        workspace_id: 'default',
        id: randomUUID(),
        asset_id: assetId,
        purpose,
        locale: code,
        name: `${purpose}.${code}`,
        file_key: randomUUID(),
        content_type: purpose === 'caption' ? 'text/vtt' : 'application/pdf',
        size: 12,
        sha256: 'b'.repeat(64),
        created_by: null,
        created_at: now
      };
      return row;
    };

    const localizedData = async (kind: 'alt' | 'caption' | 'version') => {
      if (kind === 'alt') {
        const image = await asset();
        const imageLink = await link(image.id);
        const row = alt(imageLink.id, 'en', 'A jacket');
        return {
          write: (tx: DatabaseAdapter) => tx.assetLinks.setAlt(row),
          read: () => db.assetLinks.listAlt('default', [imageLink.id]),
          remove: () => db.assetLinks.deleteAlt('default', imageLink.id, 'en'),
          row
        };
      }
      const original = await asset(kind === 'caption' ? 'video' : 'document');
      const row = file(original.id, kind, 'en');
      return {
        write: (tx: DatabaseAdapter) => tx.assets.putLocaleFile(row),
        read: () => db.assets.listLocaleFiles('default', [original.id]),
        remove: () => db.assets.deleteLocaleFile('default', original.id, kind, 'en'),
        row
      };
    };

    describe.each(['alt', 'caption', 'version'] as const)('locale used by %s', kind => {
      it('protects the locale and preserves its asset data until the reference is removed', async () => {
        const data = await localizedData(kind);
        await db.locales.updateLocale('default', 'en', { ...locale('en'), enabled: false });
        expect(await db.locales.isLocaleInUse('default', 'en')).toBe(false);
        await data.write(db);
        expect(await db.locales.isLocaleInUse('default', 'en')).toBe(true);
        expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(false);
        expect(await codeOf(db.locales.deleteLocale('default', 'en'))).toBe('foreign');
        expect(await db.locales.getLocale('default', 'en')).toMatchObject({ enabled: false });
        expect(await data.read()).toEqual([data.row]);

        await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
        await db.locales.createLocale({ ...locale('en'), workspace_id: 'other' });
        expect(await db.locales.isLocaleInUse('other', 'en')).toBe(false);
        expect(await db.locales.deleteLocale('other', 'en')).toBe(true);

        await data.remove();
        expect(await db.locales.isLocaleInUse('default', 'en')).toBe(false);
        expect(await db.locales.deleteLocale('default', 'en')).toBe(true);
      });

      it('rejects a concurrent locale deletion when the asset write wins', async () => {
        const data = await localizedData(kind);
        expect(await db.locales.isLocaleInUse('default', 'en')).toBe(false);
        const written = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const writing = db.core.transaction(async tx => {
          await data.write(tx);
          written.resolve();
          await release.promise;
        });
        try {
          await Promise.race([written.promise, writing]);
          const deletionStarted = Promise.withResolvers<void>();
          const deleting = codeOf(
            db.core.transaction(async tx => {
              const result = tx.locales.deleteLocale('default', 'en');
              deletionStarted.resolve();
              return result;
            })
          );
          // SQLite queues write transactions; PostgreSQL can start the competing delete
          // while the first transaction is still open.
          if (driver === 'postgres') await Promise.race([deletionStarted.promise, deleting]);
          release.resolve();
          await writing;
          expect(await deleting).toBe('foreign');
          expect(await data.read()).toEqual([data.row]);
          expect(await db.locales.getLocale('default', 'en')).not.toBeNull();
        } finally {
          release.resolve();
          await writing;
        }
      });

      it('rejects a concurrent asset write when the locale deletion wins', async () => {
        const data = await localizedData(kind);
        const deleted = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const deleting = db.core.transaction(async tx => {
          await tx.locales.deleteLocale('default', 'en');
          deleted.resolve();
          await release.promise;
        });
        try {
          await Promise.race([deleted.promise, deleting]);
          const writeStarted = Promise.withResolvers<void>();
          const writing = codeOf(
            db.core.transaction(async tx => {
              const result = data.write(tx);
              writeStarted.resolve();
              await result;
            })
          );
          if (driver === 'postgres') await Promise.race([writeStarted.promise, writing]);
          release.resolve();
          await deleting;
          expect(await writing).toBe('foreign');
          expect(await data.read()).toEqual([]);
          expect(await db.locales.getLocale('default', 'en')).toBeNull();
        } finally {
          release.resolve();
          await deleting;
        }
      });
    });

    it('keeps alt text per link and locale, replaces it, and removes it with the link', async () => {
      const image = await asset();
      const first = await link(image.id);
      await db.assetLinks.setAlt(alt(first.id, 'sv-SE', 'En grön jacka'));
      await db.assetLinks.setAlt(alt(first.id, 'en', 'A green jacket'));
      await db.assetLinks.setAlt(alt(first.id, 'en', 'A moss green jacket'));

      expect(
        (await db.assetLinks.listAlt('default', [first.id])).map(a => [a.locale, a.text])
      ).toEqual([
        ['en', 'A moss green jacket'],
        ['sv-SE', 'En grön jacka']
      ]);
      expect(await db.assetLinks.listAlt('default', [])).toEqual([]);

      expect(await db.assetLinks.deleteAlt('default', first.id, 'sv-SE')).toBe(true);
      expect(await db.assetLinks.deleteAlt('default', first.id, 'sv-SE')).toBe(false);

      expect(await codeOf(db.assetLinks.setAlt(alt(first.id, 'de', 'x')))).toBe('foreign');
      expect(await codeOf(db.assetLinks.setAlt(alt(randomUUID(), 'en', 'x')))).toBe('foreign');

      await db.assetLinks.deleteLink('default', first.id);
      expect(await db.assetLinks.listAlt('default', [first.id])).toEqual([]);
    });

    it('finds the images with a link that lacks alt text in a locale', async () => {
      const complete = await asset();
      const partial = await asset();
      await asset(); // not linked: nothing to describe
      const document = await asset('document');
      const completeLink = await link(complete.id);
      const partialLink = await link(partial.id);
      await link(document.id);
      await db.assetLinks.setAlt(alt(completeLink.id, 'en', 'a'));
      await db.assetLinks.setAlt(alt(completeLink.id, 'sv-SE', 'b'));
      await db.assetLinks.setAlt(alt(partialLink.id, 'en', 'c'));

      const missing = async (code: string) =>
        (
          await db.assets.listAssets({
            workspaceId: 'default',
            missingAltLocale: code,
            sort: 'recent',
            limit: 50,
            offset: 0
          })
        ).items
          .map(item => item.id)
          .sort();

      expect(await missing('sv-SE')).toEqual([partial.id]);
      expect(await missing('en')).toEqual([]);
      // Neither a document nor an image that is not linked has anything to describe
      expect(await missing('de')).toEqual([complete.id, partial.id].sort());
    });

    const defaultAlt = (assetId: string, code: string, text: string) => ({
      workspace_id: 'default',
      asset_id: assetId,
      locale: code,
      text,
      updated_by: null,
      updated_at: now
    });

    it('keeps a default alt text per asset and locale, and removes it with the asset', async () => {
      const image = await asset();
      const other = await asset();
      await db.assets.setDefaultAlt(defaultAlt(image.id, 'sv-SE', 'En jacka'));
      await db.assets.setDefaultAlt(defaultAlt(image.id, 'en', 'A jacket'));
      await db.assets.setDefaultAlt(defaultAlt(image.id, 'en', 'A green jacket'));
      await db.assets.setDefaultAlt(defaultAlt(other.id, 'en', 'Another'));

      expect(await db.assets.listDefaultAlt('default', [image.id])).toEqual([
        defaultAlt(image.id, 'en', 'A green jacket'),
        defaultAlt(image.id, 'sv-SE', 'En jacka')
      ]);
      expect(await db.assets.listDefaultAlt('default', [])).toEqual([]);

      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(true);
      expect(await codeOf(db.locales.deleteLocale('default', 'sv-SE'))).toBe('foreign');
      expect(await db.assets.deleteDefaultAlt('default', image.id, 'sv-SE')).toBe(true);
      expect(await db.assets.deleteDefaultAlt('default', image.id, 'sv-SE')).toBe(false);
      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(false);

      expect(await codeOf(db.assets.setDefaultAlt(defaultAlt(image.id, 'de', 'x')))).toBe(
        'foreign'
      );
      expect(await codeOf(db.assets.setDefaultAlt(defaultAlt(randomUUID(), 'en', 'x')))).toBe(
        'foreign'
      );

      await db.assets.deleteAsset('default', image.id);
      expect(await db.assets.listDefaultAlt('default', [image.id, other.id])).toHaveLength(1);
    });

    it('does not find an image with a default alt text in the locale', async () => {
      const image = await asset();
      await link(image.id);
      await db.assets.setDefaultAlt(defaultAlt(image.id, 'en', 'A jacket'));
      const total = async (code: string) =>
        (
          await db.assets.listAssets({
            workspaceId: 'default',
            missingAltLocale: code,
            sort: 'recent',
            limit: 50,
            offset: 0
          })
        ).total;
      expect(await total('en')).toBe(0);
      expect(await total('sv-SE')).toBe(1);
    });

    it('uses the root catalog of each asset link when filtering for missing alt text', async () => {
      const root = (await db.entities.getEntity('default', entityId))!;
      const child = randomUUID();
      const other = randomUUID();
      await db.entities.createEntity({ ...root, id: child, parent_id: entityId });
      await db.entities.createEntity({ ...root, id: other });
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'visible',
        label: 'Visible',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', entityId, 'visible', now);
      const complete = await asset();
      const partial = await asset();
      const completeLink = await link(complete.id, child);
      await link(complete.id, other);
      await link(partial.id, child);
      await db.assetLinks.setAlt(alt(completeLink.id, 'en', 'A jacket'));

      const filter = {
        workspaceId: 'default',
        missingAltLocale: 'en',
        sort: 'recent',
        limit: 1,
        offset: 0
      } as const;
      expect(
        await db.assets.listAssets({ ...filter, missingAltCatalogs: ['visible'] })
      ).toMatchObject({ total: 1, items: [{ id: partial.id }] });
      expect(await db.assets.listAssets({ ...filter, missingAltCatalogs: [] })).toEqual({
        total: 0,
        items: []
      });
      expect((await db.assets.listAssets(filter)).total).toBe(2);
    });

    it('keeps one file per asset, purpose and locale, and returns the one it replaces', async () => {
      const video = await asset();
      const first = file(video.id, 'caption', 'en');
      expect(await db.assets.putLocaleFile(first)).toBeNull();
      await db.assets.putLocaleFile(file(video.id, 'caption', 'sv-SE'));

      const second = { ...file(video.id, 'caption', 'en'), name: 'textning på engelska.vtt' };
      expect(await db.assets.putLocaleFile(second)).toMatchObject({
        id: first.id,
        name: 'caption.en'
      });
      expect(await db.assets.getLocaleFile('default', video.id, 'caption', 'en')).toMatchObject({
        id: second.id,
        name: 'textning på engelska.vtt',
        content_type: 'text/vtt',
        size: 12
      });
      expect(
        (await db.assets.listLocaleFiles('default', [video.id])).map(f => [f.locale, f.name])
      ).toEqual([
        ['en', 'textning på engelska.vtt'],
        ['sv-SE', 'caption.sv-SE']
      ]);
      expect(await db.assets.getLocaleFile('default', video.id, 'version', 'en')).toBeNull();

      expect(await db.assets.deleteLocaleFile('default', video.id, 'caption', 'en')).toMatchObject({
        id: second.id
      });
      expect(await db.assets.deleteLocaleFile('default', video.id, 'caption', 'en')).toBeNull();
      expect(await codeOf(db.assets.putLocaleFile(file(video.id, 'caption', 'de')))).toBe(
        'foreign'
      );

      // They go with the asset
      await db.assets.deleteAsset('default', video.id);
      expect(await db.assets.listLocaleFiles('default', [video.id])).toEqual([]);
    });

    it('keeps whether a role requires alt text', async () => {
      await db.assetLinks.updateRole({
        ...(await db.assetLinks.getRole('default', 'main'))!,
        alt_required: true
      });
      expect((await db.assetLinks.getRole('default', 'main'))!.alt_required).toBe(true);
      expect((await db.assetLinks.getRole('default', 'gallery'))!.alt_required).toBe(false);
    });
  });
}

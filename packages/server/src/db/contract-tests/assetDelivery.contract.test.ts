import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AssetRenditionDb,
  ChannelAssetConfigDb
} from '../../domain/assets/db/assetDeliveryDatabase';
import type { AssetLinkDb } from '../../domain/assets/db/assetLinksDatabase';
import type { AssetDb } from '../../domain/assets/db/assetsDatabase';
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
  describe.skipIf(skip)(`asset delivery (${driver})`, () => {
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
      for (const code of ['web', 'amazon']) {
        await db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          locale_codes: ['en'],
          catalog_code: null,
          category_trees: [],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      }
    });

    afterEach(() => dispose());

    const asset = async (kind: AssetDb['kind'] = 'image') => {
      const row: AssetDb = {
        id: randomUUID(),
        workspace_id: 'default',
        kind,
        name: `file.${kind}`,
        content_type: kind === 'image' ? 'image/jpeg' : 'application/pdf',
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

    const link = async (assetId: string) => {
      const row: AssetLinkDb = {
        workspace_id: 'default',
        id: randomUUID(),
        entity_id: entityId,
        asset_id: assetId,
        role_code: 'gallery',
        sort_order: 0,
        created_by: null,
        created_at: now
      };
      await db.assetLinks.createLink(row);
      return row;
    };

    const rendition = (assetId: string, channel: string, code: string): AssetRenditionDb => ({
      workspace_id: 'default',
      asset_id: assetId,
      channel_code: channel,
      rendition_code: code,
      file_key: randomUUID(),
      content_type: 'image/webp',
      width: 2000,
      height: 1500,
      size: 123456,
      source_sha256: 'a'.repeat(64),
      spec: '["webp",2000,2000,"inside",80]',
      created_at: now
    });

    describe('link channels', () => {
      it('replace the channels of a link, and list them by link', async () => {
        const first = await link((await asset()).id);
        const second = await link((await asset()).id);
        expect(await db.assetDelivery.listLinkChannels('default', [first.id])).toEqual([]);
        await db.assetDelivery.setLinkChannels('default', first.id, ['web', 'amazon', 'web']);
        await db.assetDelivery.setLinkChannels('default', second.id, ['web']);
        expect(await db.assetDelivery.listLinkChannels('default', [first.id, second.id])).toEqual([
          ...[first.id, second.id].toSorted().flatMap(id =>
            id === first.id
              ? [
                  { link_id: id, channel_code: 'amazon' },
                  { link_id: id, channel_code: 'web' }
                ]
              : [{ link_id: id, channel_code: 'web' }]
          )
        ]);
        await db.assetDelivery.setLinkChannels('default', first.id, []);
        expect(await db.assetDelivery.listLinkChannels('default', [first.id])).toEqual([]);
        expect(await db.assetDelivery.listLinkChannels('default', [])).toEqual([]);
      });

      it('list the links limited to a channel with all their channels', async () => {
        const both = await link((await asset()).id);
        const web = await link((await asset()).id);
        await link((await asset()).id);
        await db.assetDelivery.setLinkChannels('default', both.id, ['web', 'amazon']);
        await db.assetDelivery.setLinkChannels('default', web.id, ['web']);

        expect(await db.assetDelivery.listLinksOfChannel('default', 'amazon')).toEqual([
          { link_id: both.id, channels: ['amazon', 'web'] }
        ]);
        expect(await db.assetDelivery.listLinksOfChannel('default', 'web')).toEqual(
          [
            { link_id: both.id, channels: ['amazon', 'web'] },
            { link_id: web.id, channels: ['web'] }
          ].toSorted((a, b) => a.link_id.localeCompare(b.link_id))
        );
      });

      it('refuse an unknown channel and go with the link', async () => {
        const row = await link((await asset()).id);
        expect(await codeOf(db.assetDelivery.setLinkChannels('default', row.id, ['nope']))).toBe(
          'foreign'
        );
        await db.assetDelivery.setLinkChannels('default', row.id, ['web']);
        await db.assetLinks.deleteLink('default', row.id);
        expect(await db.assetDelivery.listLinkChannels('default', [row.id])).toEqual([]);
      });
    });

    describe('channel configuration', () => {
      const config: ChannelAssetConfigDb = {
        channel_code: 'web',
        video: 'link',
        document: 'file',
        renditions: [
          {
            code: 'zoom',
            format: 'webp',
            max_width: 2000,
            max_height: 2000,
            fit: 'inside',
            quality: 80
          },
          {
            code: 'tile',
            format: 'jpg',
            max_width: 1200,
            max_height: 1200,
            fit: 'cover',
            quality: 90
          }
        ],
        rules: [
          { id: 'b', type: 'white_background', role_code: 'main', count: null },
          { id: 'a', type: 'min_count', role_code: null, count: 3 }
        ],
        public_images: true
      };

      it('starts empty and keeps renditions and rules in the order given', async () => {
        expect(await db.assetDelivery.getChannelConfig('default', 'web')).toEqual({
          channel_code: 'web',
          video: 'file',
          document: 'file',
          renditions: [],
          rules: [],
          public_images: false
        });
        await db.assetDelivery.replaceChannelConfig('default', config);
        expect(await db.assetDelivery.getChannelConfig('default', 'web')).toEqual(config);
        expect(await db.assetDelivery.listChannelConfigs('default')).toEqual([config]);
        expect((await db.assetDelivery.getChannelConfig('default', 'amazon')).renditions).toEqual(
          []
        );
      });

      it('replaces what was there', async () => {
        await db.assetDelivery.replaceChannelConfig('default', config);
        const smaller: ChannelAssetConfigDb = {
          ...config,
          video: 'file',
          renditions: [config.renditions[1]!],
          rules: []
        };
        await db.assetDelivery.replaceChannelConfig('default', smaller);
        expect(await db.assetDelivery.getChannelConfig('default', 'web')).toEqual(smaller);
      });

      it('refuses an unknown channel', async () => {
        expect(
          await codeOf(
            db.assetDelivery.replaceChannelConfig('default', { ...config, channel_code: 'nope' })
          )
        ).toBe('foreign');
      });
    });

    describe('renditions', () => {
      it('are added, replaced under the same code, listed and deleted', async () => {
        const image = await asset();
        const web = rendition(image.id, 'web', 'zoom');
        await db.assetDelivery.upsertRendition(web);
        await db.assetDelivery.upsertRendition(rendition(image.id, 'amazon', 'zoom'));
        const replaced = { ...web, file_key: randomUUID(), width: 1000 };
        await db.assetDelivery.upsertRendition(replaced);

        expect(
          await db.assetDelivery.listRenditions('default', { assetIds: [image.id] })
        ).toHaveLength(2);
        expect(
          await db.assetDelivery.listRenditions('default', { assetIds: [image.id], channel: 'web' })
        ).toEqual([replaced]);
        expect(await db.assetDelivery.listRenditions('default', { assetIds: [] })).toEqual([]);

        expect(await db.assetDelivery.deleteRendition('default', image.id, 'web', 'zoom')).toBe(
          true
        );
        expect(await db.assetDelivery.deleteRendition('default', image.id, 'web', 'zoom')).toBe(
          false
        );
        expect(await db.assetDelivery.listRenditions('default', { channel: 'web' })).toEqual([]);
      });

      it('are found by the key of their file', async () => {
        const image = await asset();
        const row = rendition(image.id, 'web', 'zoom');
        await db.assetDelivery.upsertRendition(row);
        expect(await db.assetDelivery.getRenditionByFile('default', row.file_key)).toEqual(row);
        expect(await db.assetDelivery.getRenditionByFile('default', randomUUID())).toBeNull();
        expect(await db.assetDelivery.getRenditionByFile('other', row.file_key)).toBeNull();
      });

      it('are kept for their links once retired, until deleted or their asset is', async () => {
        const image = await asset();
        const other = await asset();
        const row = rendition(image.id, 'web', 'zoom');
        await db.assetDelivery.retireRendition(row, now);
        const retired = { ...row, retired_at: now };
        expect(await db.assetDelivery.getRenditionByFile('default', row.file_key)).toEqual(row);
        const listRetired = (filter: { assetIds?: string[]; channel?: string }) =>
          db.assetDelivery.listRetiredRenditions('default', filter);
        expect(await listRetired({ assetIds: [image.id] })).toEqual([retired]);
        expect(await listRetired({ channel: 'amazon' })).toEqual([]);
        expect(await db.assetDelivery.listRetiredBefore(now)).toEqual([]);
        expect(await db.assetDelivery.listRetiredBefore(new Date(now.getTime() + 1))).toEqual([
          retired
        ]);

        // As when the asset is merged into the other
        await db.assetDelivery.retireRendition({ ...row, asset_id: other.id }, now);
        await db.assets.deleteAsset('default', image.id);
        expect(await listRetired({})).toMatchObject([{ asset_id: other.id }]);
        await db.assetDelivery.deleteRetiredRendition('default', row.file_key);
        expect(await listRetired({})).toEqual([]);

        await db.assetDelivery.retireRendition(rendition(other.id, 'web', 'zoom'), now);
        await db.assets.deleteAsset('default', other.id);
        expect(await listRetired({})).toEqual([]);
      });

      it('go with their asset', async () => {
        const image = await asset();
        await db.assetDelivery.upsertRendition(rendition(image.id, 'web', 'zoom'));
        await db.assets.deleteAsset('default', image.id);
        expect(await db.assetDelivery.listRenditions('default', {})).toEqual([]);
      });
    });

    it('keeps replaced files until they are deleted or their asset is', async () => {
      const document = await asset('document');
      const other = await asset('document');
      const file = {
        workspace_id: 'default',
        asset_id: document.id,
        scope: 'assets',
        file_key: randomUUID(),
        retired_at: now
      };
      await db.assetDelivery.retireFile(file);
      expect(await db.assetDelivery.listRetiredFiles('default', [document.id])).toEqual([file]);
      expect(await db.assetDelivery.listRetiredFiles('other', [document.id])).toEqual([]);
      expect(await db.assetDelivery.listRetiredFilesBefore(now)).toEqual([]);
      const after = new Date(now.getTime() + 1);
      expect(await db.assetDelivery.listRetiredFilesBefore(after)).toEqual([file]);

      // As when the asset is merged into the other
      await db.assetDelivery.retireFile({ ...file, asset_id: other.id });
      await db.assets.deleteAsset('default', document.id);
      expect(await db.assetDelivery.listRetiredFiles('default', [other.id])).toHaveLength(1);
      await db.assetDelivery.deleteRetiredFile('default', file.file_key);
      expect(await db.assetDelivery.listRetiredFilesBefore(after)).toEqual([]);

      await db.assetDelivery.retireFile({ ...file, asset_id: other.id });
      await db.assets.deleteAsset('default', other.id);
      expect(await db.assetDelivery.listRetiredFilesBefore(after)).toEqual([]);
    });

    describe('image state', () => {
      it('lists the images of the workspace', async () => {
        const image = await asset('image');
        await asset('document');
        expect(await db.assetDelivery.listImageAssetIds('default')).toEqual([image.id]);
      });

      it('keeps whether the background is white, and what has not been checked is left out', async () => {
        const [white, dark, unchecked] = [await asset(), await asset(), await asset()];
        await db.assetDelivery.setWhiteBackground('default', white.id, true);
        await db.assetDelivery.setWhiteBackground('default', dark.id, false);
        const ids = [white.id, dark.id, unchecked.id];
        expect(await db.assetDelivery.listWhiteBackground('default', ids)).toEqual(
          new Map([
            [white.id, true],
            [dark.id, false]
          ])
        );
        await db.assetDelivery.setWhiteBackground('default', white.id, null);
        expect((await db.assetDelivery.listWhiteBackground('default', ids)).has(white.id)).toBe(
          false
        );
        expect(await db.assetDelivery.listWhiteBackground('default', [])).toEqual(new Map());
      });
    });
  });
}

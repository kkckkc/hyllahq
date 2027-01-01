import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const ws = 'default';
const dates = { created_at: now, updated_at: now };
const criteria: CatalogCriterion[] = [
  {
    entity_type_id: 'product',
    record_filter: { match: 'all', conditions: [{ field: 'text', text: 'outerwear' }] }
  }
];

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`channel conditions (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    const entity = (id: string, type = 'product', parent: string | null = null) =>
      db.entities.createEntity({
        id,
        workspace_id: ws,
        entity_type_id: type,
        family_id: `${type}-family`,
        parent_id: parent,
        variant_definition_id: null,
        axis_key: null,
        status: 'active',
        ...dates
      });
    const channel = (code: string, catalog_code: string | null, narrowed: boolean) =>
      db.locales.createChannel({
        workspace_id: ws,
        code,
        label: code,
        catalog_code,
        criteria: narrowed ? criteria : null,
        locale_codes: [],
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });
    const listed = async (code: string) =>
      (await db.entities.listEntities(ws, { channel_conditions: code }))
        .map(one => one.id)
        .toSorted();

    beforeEach(async () => {
      ({ db, dispose } = await create());
      for (const id of ['product', 'brand']) {
        await db.entities.createEntityType({
          id,
          workspace_id: ws,
          code: id,
          label: id,
          plugin: null,
          sort_order: 0,
          ...dates
        });
        await db.entities.createFamily({
          id: `${id}-family`,
          workspace_id: ws,
          entity_type_id: id,
          code: 'default',
          label: 'Default',
          is_default: true,
          sort_order: 0,
          ...dates
        });
      }
      // Two products with a variant each, of which one matches, one in no catalog, and a brand
      await entity('jacket');
      await entity('jacket-m', 'product', 'jacket');
      await entity('shoe');
      await entity('shoe-m', 'product', 'shoe');
      await entity('parka');
      await entity('acme', 'brand');
      await db.catalogs.createCatalog({
        workspace_id: ws,
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      for (const id of ['jacket', 'shoe', 'acme']) {
        await db.catalogs.addToCatalog(ws, id, 'shop', now);
      }
      await channel('all', 'shop', false);
      await channel('narrow', 'shop', true);
      await db.core.transaction(tx => tx.channels.addProducts(ws, 'narrow', ['jacket', 'parka']));
    });

    afterEach(() => dispose());

    it('keeps the conditions of a channel, and the products that meet them', async () => {
      const stored = async (code: string) => (await db.locales.getChannel(ws, code))?.criteria;
      expect(await stored('all')).toBeNull();
      expect(await stored('narrow')).toEqual(criteria);
      expect(await db.channels.listNarrowedWorkspaceIds()).toEqual([ws]);
      expect(await db.channels.listProducts(ws, 'narrow')).toEqual(['jacket', 'parka']);

      await db.channels.addProducts(ws, 'narrow', ['jacket', 'shoe']);
      await db.channels.removeProducts(ws, 'narrow', ['parka', 'gone']);
      expect(await db.channels.listProducts(ws, 'narrow')).toEqual(['jacket', 'shoe']);

      const existing = (await db.locales.getChannel(ws, 'narrow'))!;
      const { criteria: _criteria, ...rest } = existing;
      await db.locales.updateChannel(ws, 'narrow', rest);
      expect(await stored('narrow')).toEqual(criteria);
      await db.locales.updateChannel(ws, 'narrow', { ...rest, criteria: null });
      expect(await stored('narrow')).toBeNull();
      expect(await db.channels.listNarrowedWorkspaceIds()).toEqual([]);

      await db.locales.deleteChannel(ws, 'narrow');
      expect(await db.channels.listProducts(ws, 'narrow')).toEqual([]);
    });

    it('leaves out the products of a type with conditions that do not meet them', async () => {
      const ids = ['jacket', 'jacket-m', 'shoe', 'shoe-m', 'parka', 'acme', 'gone'];
      expect((await db.channels.leftOut(ws, 'narrow', ids)).toSorted()).toEqual(['shoe', 'shoe-m']);
      expect(await db.channels.leftOut(ws, 'all', ids)).toEqual([]);
      expect(await db.channels.leftOut(ws, 'narrow', [])).toEqual([]);

      expect(await listed('narrow')).toEqual(['acme', 'jacket', 'jacket-m', 'parka']);
      expect(await listed('all')).toHaveLength(6);
      expect(
        await db.entities.countEntities(ws, {
          channel_conditions: 'narrow',
          within_catalogs: [['shop']]
        })
      ).toBe(3);
    });

    it('finds what a channel is sent', async () => {
      const found = async (code: string, entity_type_id = 'product') =>
        (
          await db.entities.searchEntities(ws, {
            entity_type_id,
            filter: { match: 'all', conditions: [{ field: 'channel', channel: code }] },
            limit: 10,
            offset: 0
          })
        ).items
          .map(item => item.entity.id)
          .toSorted();
      expect(await found('all')).toEqual(['jacket', 'shoe']);
      expect(await found('narrow')).toEqual(['jacket']);
      expect(await found('narrow', 'brand')).toEqual(['acme']);
      const { total } = await db.entities.searchEntities(ws, {
        entity_type_id: 'product',
        within_catalogs: [['shop']],
        limit: 10,
        offset: 0
      });
      expect(total).toBe(2);
    });

    it('counts only what a channel is sent', async () => {
      for (const id of ['jacket', 'jacket-m', 'shoe', 'shoe-m', 'parka', 'acme']) {
        await db.completeness.replaceForEntity(
          ws,
          id,
          ['all', 'narrow'].map(code => ({
            channel: code,
            locale: 'en',
            required: 1,
            filled: 1,
            missing: []
          }))
        );
      }
      const channels = ['all', 'narrow'].map(code => ({ code, catalog_code: 'shop' }));
      expect(await db.completeness.channelValidity(ws, channels, {})).toMatchObject([
        { channel: 'all', records: 5 },
        { channel: 'narrow', records: 3 }
      ]);
      const about = { channel: 'narrow', locale: 'en' };
      expect(await db.completeness.catalogReadiness(ws, ['narrow'], [['shop']])).toMatchObject([
        { ...about, entity_type_id: 'brand', records: 1 },
        { ...about, entity_type_id: 'product', records: 2 }
      ]);
      // A channel without conditions is still counted over every record
      expect(await db.completeness.overview(ws, {})).toMatchObject([
        { channel: 'all', entities: 6 },
        { channel: 'narrow', entities: 3 }
      ]);
    });

    it('has pending what no longer meets the conditions', async () => {
      await db.auth.createUser({
        id: 'user',
        username: 'user',
        email: null,
        display_name: 'User',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        ...dates
      });
      const target = async (channel_code: string) => {
        const id = `target-${channel_code}`;
        await db.deliveries.createTarget({
          id,
          workspace_id: ws,
          channel_code,
          name: id,
          method: 'file',
          format: 'json',
          locale: '',
          follows: 'live',
          send: 'everything',
          config: {},
          validation_rules: [],
          output_template: null,
          assets: 'none',
          assets_folder: 'assets',
          gdsn: null,
          amazon: null,
          merchant: null,
          fast_path: null,
          secret_encrypted: null,
          enabled: true,
          owner_user_id: 'user',
          reach: null,
          ...dates
        });
        await db.listings.record(
          ws,
          id,
          ['jacket-m', 'shoe-m', 'acme'].map(entity_id => ({
            entity_id,
            root_id: entity_id.replace('-m', ''),
            history_sequence: null,
            row: { entity_id, level: 0, values: {} }
          })),
          'run',
          null,
          now
        );
        return (await db.listings.pending(ws, id)).map(item => item.entity_id);
      };
      expect(await target('all')).toEqual([]);
      expect(await target('narrow')).toEqual(['shoe-m']);
    });
  });
}

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetLinkDb, AssetRoleDb } from '../../domain/assets/db/assetLinksDatabase';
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

const role = (code: string, overrides: Partial<AssetRoleDb> = {}): AssetRoleDb => ({
  workspace_id: 'default',
  code,
  label: code,
  kinds: ['image'],
  single: false,
  demote_to: null,
  alt_required: false,
  sort_order: 0,
  created_at: now,
  ...overrides
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`asset links (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityTypeId: string;
    let familyId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      entityTypeId = randomUUID();
      familyId = randomUUID();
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
    });

    afterEach(() => dispose());

    const entity = async () => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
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
      return id;
    };

    const asset = async () => {
      const row: AssetDb = {
        id: randomUUID(),
        workspace_id: 'default',
        kind: 'image',
        name: 'front.jpg',
        content_type: 'image/jpeg',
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

    const linkOf = (entityId: string, assetId: string, roleCode: string, sort = 0) => {
      const link: AssetLinkDb = {
        workspace_id: 'default',
        id: randomUUID(),
        entity_id: entityId,
        asset_id: assetId,
        role_code: roleCode,
        sort_order: sort,
        created_by: null,
        created_at: now
      };
      return link;
    };

    it('pages through the links of a type in given roles and kinds', async () => {
      const [one, two] = [await entity(), await entity()];
      const image = await asset();
      const links = [
        linkOf(one, image.id, 'main'),
        linkOf(two, image.id, 'main'),
        linkOf(two, image.id, 'gallery')
      ];
      for (const link of links) await db.assetLinks.createLink(link);
      const read = (pairs: { role: string; kind: AssetDb['kind'] }[], offset = 0) =>
        db.assetLinks.listLinksOfType('default', entityTypeId, pairs, { limit: 1, offset });
      const main = [{ role: 'main', kind: 'image' as const }];
      const [first, second] = [await read(main), await read(main, 1)];
      expect([first.total, second.total]).toEqual([2, 2]);
      expect([...first.items, ...second.items].map(link => link.id).sort()).toEqual(
        [links[0]!.id, links[1]!.id].sort()
      );
      expect(first.items[0]).toMatchObject({ asset_name: 'front.jpg', kind: 'image' });
      expect(await read([{ role: 'main', kind: 'video' }])).toEqual({ items: [], total: 0 });
      expect(await read([])).toEqual({ items: [], total: 0 });
      expect(
        await db.assetLinks.listLinksOfType('default', randomUUID(), main, { limit: 1, offset: 0 })
      ).toEqual({ items: [], total: 0 });
    });

    it('keeps roles with their kinds, order and demotion, and starts with the defaults', async () => {
      // The default workspace has the roles every workspace starts with
      const defaults = await db.assetLinks.listRoles('default');
      expect(defaults.map(r => r.code).slice(0, 2)).toEqual(['main', 'gallery']);
      expect(defaults[0]).toMatchObject({
        single: true,
        demote_to: 'gallery',
        kinds: ['image']
      });

      await db.assetLinks.createRole(
        role('manual', { kinds: ['document', 'image'], sort_order: 99 })
      );
      expect(await db.assetLinks.getRole('default', 'manual')).toMatchObject({
        kinds: ['document', 'image'],
        single: false,
        sort_order: 99
      });
      expect(await codeOf(db.assetLinks.createRole(role('manual')))).toBe('unique');

      await db.assetLinks.updateRole({
        ...role('manual'),
        label: 'Manual',
        single: true
      });
      expect(await db.assetLinks.getRole('default', 'manual')).toMatchObject({
        label: 'Manual',
        single: true
      });
      expect(await db.assetLinks.getRole('other', 'manual')).toBeNull();
    });

    it('tells the kinds linked in a role, and whether a record has several links in it', async () => {
      const [a, b] = [await entity(), await entity()];
      const [one, two] = [await asset(), await asset()];
      expect(await db.assetLinks.listKindsInRole('default', 'gallery')).toEqual([]);

      await db.assetLinks.createLink(linkOf(a, one.id, 'gallery'));
      await db.assetLinks.createLink(linkOf(b, two.id, 'gallery'));
      await db.assetLinks.createLink(linkOf(a, two.id, 'detail'));
      expect(await db.assetLinks.listKindsInRole('default', 'gallery')).toEqual(['image']);
      expect(await db.assetLinks.hasCrowdedLevel('default', 'gallery')).toBe(false);

      await db.assetLinks.createLink(linkOf(a, two.id, 'gallery', 1));
      expect(await db.assetLinks.hasCrowdedLevel('default', 'gallery')).toBe(true);
      expect(await db.assetLinks.hasCrowdedLevel('other', 'gallery')).toBe(false);
    });

    it('forgets the demotion to a role that is deleted', async () => {
      await db.assetLinks.createRole(role('extra'));
      await db.assetLinks.createRole(role('hero', { single: true, demote_to: 'extra' }));
      expect(await db.assetLinks.deleteRole('default', 'extra')).toBe(true);
      expect(await db.assetLinks.deleteRole('default', 'extra')).toBe(false);
      expect((await db.assetLinks.getRole('default', 'hero'))!.demote_to).toBeNull();
    });

    it('links an asset once per record and role, and to any number of records', async () => {
      const [a, b] = [await entity(), await entity()];
      const picture = await asset();
      await db.assetLinks.createLink(linkOf(a, picture.id, 'gallery'));
      expect(await codeOf(db.assetLinks.createLink(linkOf(a, picture.id, 'gallery')))).toBe(
        'unique'
      );
      await db.assetLinks.createLink(linkOf(a, picture.id, 'detail'));
      await db.assetLinks.createLink(linkOf(b, picture.id, 'gallery'));
      expect(await db.assetLinks.listLinksOfAsset('default', picture.id)).toHaveLength(3);
      expect((await db.assets.getAsset('default', picture.id))!.usage_count).toBe(3);
    });

    it('points a link at another asset, keeping its record and role', async () => {
      const a = await entity();
      const [from, to] = [await asset(), await asset()];
      const link = linkOf(a, from.id, 'gallery');
      await db.assetLinks.createLink(link);

      await db.assetLinks.setLinkAsset('default', link.id, to.id);

      expect(await db.assetLinks.listLinksOfAsset('default', from.id)).toEqual([]);
      expect(await db.assetLinks.getLink('default', link.id)).toMatchObject({
        asset_id: to.id,
        entity_id: a,
        role_code: 'gallery'
      });
    });

    it('refuses links to an unknown record, asset or role', async () => {
      const [a, picture] = [await entity(), await asset()];
      expect(await codeOf(db.assetLinks.createLink(linkOf('nope', picture.id, 'gallery')))).toBe(
        'foreign'
      );
      expect(await codeOf(db.assetLinks.createLink(linkOf(a, 'nope', 'gallery')))).toBe('foreign');
      expect(await codeOf(db.assetLinks.createLink(linkOf(a, picture.id, 'nope')))).toBe('foreign');
    });

    it('lists the links of records in their order, and moves and deletes them', async () => {
      const [a, b] = [await entity(), await entity()];
      const [one, two] = [await asset(), await asset()];
      const second = linkOf(a, two.id, 'gallery', 1);
      const first = linkOf(a, one.id, 'gallery', 0);
      const other = linkOf(b, one.id, 'detail');
      for (const link of [second, first, other]) await db.assetLinks.createLink(link);

      expect((await db.assetLinks.listLinks('default', [a])).map(link => link.id)).toEqual([
        first.id,
        second.id
      ]);
      expect(await db.assetLinks.listLinks('default', [])).toEqual([]);
      expect(await db.assetLinks.listLinks('default', [a, b])).toHaveLength(3);

      await db.assetLinks.updateLink({
        ...first,
        role_code: 'detail',
        sort_order: 5
      });
      expect(await db.assetLinks.getLink('default', first.id)).toMatchObject({
        role_code: 'detail',
        sort_order: 5
      });
      expect(await db.assetLinks.deleteLink('default', first.id)).toBe(true);
      expect(await db.assetLinks.deleteLink('default', first.id)).toBe(false);
    });

    it('keeps a role with links and an asset that is linked', async () => {
      const [a, picture] = [await entity(), await asset()];
      const link = linkOf(a, picture.id, 'gallery');
      await db.assetLinks.createLink(link);
      expect(await codeOf(db.assetLinks.deleteRole('default', 'gallery'))).toBe('foreign');
      expect(await codeOf(db.assets.deleteAsset('default', picture.id))).toBe('foreign');
      await db.assetLinks.deleteLink('default', link.id);
      expect(await db.assets.deleteAsset('default', picture.id)).not.toBeNull();
    });

    it('hides a link for a record, once, and shows it again', async () => {
      const [model, colour, size] = [await entity(), await entity(), await entity()];
      const link = linkOf(model, (await asset()).id, 'gallery');
      await db.assetLinks.createLink(link);

      await db.assetLinks.hide('default', colour, link.id, now);
      await db.assetLinks.hide('default', colour, link.id, now);
      await db.assetLinks.hide('default', size, link.id, now);
      expect(await db.assetLinks.listHidden('default', [colour])).toEqual([
        { entity_id: colour, link_id: link.id }
      ]);
      expect(await db.assetLinks.listHidden('default', [])).toEqual([]);
      expect(await db.assetLinks.listHiddenOfLink('default', link.id)).toHaveLength(2);

      expect(await db.assetLinks.show('default', colour, link.id)).toBe(true);
      expect(await db.assetLinks.show('default', colour, link.id)).toBe(false);
      expect(await codeOf(db.assetLinks.hide('default', 'nope', link.id, now))).toBe('foreign');
    });

    it('drops the hides of a link that is deleted', async () => {
      const [model, colour] = [await entity(), await entity()];
      const link = linkOf(model, (await asset()).id, 'gallery');
      await db.assetLinks.createLink(link);
      await db.assetLinks.hide('default', colour, link.id, now);
      await db.assetLinks.deleteLink('default', link.id);
      expect(await db.assetLinks.listHidden('default', [colour])).toEqual([]);
    });

    it('sorts assets by how many links they have', async () => {
      const [a, b] = [await entity(), await entity()];
      const [unused, popular] = [await asset(), await asset()];
      await db.assetLinks.createLink(linkOf(a, popular.id, 'gallery'));
      await db.assetLinks.createLink(linkOf(b, popular.id, 'gallery'));
      const { items } = await db.assets.listAssets({
        workspaceId: 'default',
        sort: 'used',
        limit: 10,
        offset: 0
      });
      expect(items.map(item => [item.id, item.usage_count])).toEqual([
        [popular.id, 2],
        [unused.id, 0]
      ]);
    });
  });
}

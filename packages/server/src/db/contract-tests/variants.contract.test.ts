import { randomUUID } from 'node:crypto';
import type { Access } from '@hyllahq/api-types/permissions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { ChannelDb } from '../../domain/locales/db/localesDatabase';
import type { VariantDefinitionDb } from '../../domain/variants/db/variantsDatabase';
import { flattenToLevel } from '../../domain/variants/flattenExport';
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

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`variants (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let entityTypeId: string;
    let familyId: string;
    let colour: string;
    let size: string;
    let note: string;

    const attribute = async (code: string) => {
      const id = randomUUID();
      await db.attributes.createAttribute({
        id,
        workspace_id: 'default',
        code,
        label: code,
        description: '',
        type: 'text',
        config: {},
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui', 'rule:*', '*'],
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now
      });
      return id;
    };

    const definition = (overrides: Partial<VariantDefinitionDb> = {}): VariantDefinitionDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      family_id: familyId,
      code: 'colour_size',
      label: 'Colour and size',
      levels: [
        { axes: [colour], attributes: [note] },
        { axes: [size], attributes: [] }
      ],
      created_at: now,
      updated_at: now,
      ...overrides
    });

    const entity = (overrides: Partial<EntityDb> = {}): EntityDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_type_id: entityTypeId,
      family_id: familyId,
      parent_id: null,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now,
      ...overrides
    });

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
      colour = await attribute('colour');
      size = await attribute('size');
      note = await attribute('note');
    });

    afterEach(() => dispose());

    it('stores definitions with their levels in order', async () => {
      const created = definition();
      await db.variants.createDefinition(created);

      expect(await db.variants.getDefinition('default', created.id)).toEqual(created);
      expect(await db.variants.listDefinitions('default', familyId)).toEqual([created]);
      expect(await db.variants.getDefinition('default', 'missing')).toBeNull();
      expect(await db.variants.listDefinitions('default', randomUUID())).toEqual([]);
    });

    it('lets an attribute be owned by one level only', async () => {
      const twice = definition({
        levels: [
          { axes: [colour], attributes: [] },
          { axes: [size], attributes: [colour] }
        ]
      });
      expect(await codeOf(db.core.transaction(tx => tx.variants.createDefinition(twice)))).toBe(
        'unique'
      );
      expect(await db.variants.getDefinition('default', twice.id)).toBeNull();
    });

    it('keeps codes unique within a family and checks references', async () => {
      await db.variants.createDefinition(definition());
      expect(await codeOf(db.variants.createDefinition(definition()))).toBe('unique');
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.variants.createDefinition(definition({ code: 'x', family_id: randomUUID() }))
          )
        )
      ).toBe('foreign');
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.variants.createDefinition(
              definition({
                code: 'y',
                levels: [{ axes: [randomUUID()], attributes: [] }]
              })
            )
          )
        )
      ).toBe('foreign');
    });

    it('replaces the levels of a definition', async () => {
      const created = definition();
      await db.variants.createDefinition(created);
      const levels = [{ axes: [size], attributes: [note] }];
      const later = new Date(now.getTime() + 1000);

      expect(
        await db.core.transaction(tx =>
          tx.variants.updateDefinition({
            id: created.id,
            workspace_id: 'default',
            label: 'Size only',
            levels,
            updated_at: later
          })
        )
      ).toBe(true);
      expect(await db.variants.getDefinition('default', created.id)).toEqual({
        ...created,
        label: 'Size only',
        levels,
        updated_at: later
      });
      expect(
        await db.variants.updateDefinition({
          id: 'missing',
          workspace_id: 'default',
          label: 'x',
          levels,
          updated_at: later
        })
      ).toBe(false);
    });

    it('deletes a definition that no entity uses', async () => {
      const created = definition();
      await db.variants.createDefinition(created);
      const root = entity({ variant_definition_id: created.id });
      await db.entities.createEntity(root);

      expect(
        await codeOf(db.core.transaction(tx => tx.variants.deleteDefinition('default', created.id)))
      ).toBe('foreign');
      expect(await db.variants.getDefinition('default', created.id)).toEqual(created);

      const unused = definition({
        code: 'unused',
        levels: [{ axes: [size], attributes: [] }]
      });
      await db.variants.createDefinition(unused);
      expect(
        await db.core.transaction(tx => tx.variants.deleteDefinition('default', unused.id))
      ).toBe(true);
      expect(await db.variants.getDefinition('default', unused.id)).toBeNull();
      expect(
        await db.core.transaction(tx => tx.variants.deleteDefinition('default', 'missing'))
      ).toBe(false);
    });

    it('keeps the axis combinations of siblings unique', async () => {
      const created = definition();
      await db.variants.createDefinition(created);
      const root = entity({ variant_definition_id: created.id });
      const other = entity({ variant_definition_id: created.id });
      await db.entities.createEntity(root);
      await db.entities.createEntity(other);

      const variant = (parent: EntityDb, key: string | null) =>
        entity({
          parent_id: parent.id,
          variant_definition_id: created.id,
          axis_key: key
        });
      await db.entities.createEntity(variant(root, '[["c","red"]]'));
      await db.entities.createEntity(variant(root, '[["c","blue"]]'));
      expect(await codeOf(db.entities.createEntity(variant(root, '[["c","red"]]')))).toBe('unique');
      // Another parent may have the same combination
      await db.entities.createEntity(variant(other, '[["c","red"]]'));
    });

    it('moves an entity to another parent', async () => {
      const created = definition();
      await db.variants.createDefinition(created);
      const first = entity({ variant_definition_id: created.id });
      const second = entity({ variant_definition_id: created.id });
      await db.entities.createEntity(first);
      await db.entities.createEntity(second);
      const child = entity({
        parent_id: first.id,
        variant_definition_id: created.id,
        axis_key: '[["c","red"]]'
      });
      await db.entities.createEntity(child);

      expect(await db.entities.updateEntity({ ...child, parent_id: second.id })).toBe(true);
      expect((await db.entities.getEntity('default', child.id))?.parent_id).toBe(second.id);
      expect(await db.entities.listEntities('default', { parent_id: first.id })).toEqual([]);

      // A parent of another type is refused by the database
      expect(await codeOf(db.entities.updateEntity({ ...child, parent_id: randomUUID() }))).toBe(
        'foreign'
      );
    });

    it('exports visible variant trees in the channel assortment', async () => {
      const workspace = 'default';
      for (const code of ['web', 'print']) {
        await db.catalogs.createCatalog({
          workspace_id: workspace,
          code,
          label: code,
          created_at: now
        });
      }
      const created = definition();
      await db.variants.createDefinition(created);
      const webOnly = entity();
      const printOnly = entity();
      const shared = entity({ variant_definition_id: created.id });
      const unassigned = entity();
      const child = entity({
        parent_id: shared.id,
        variant_definition_id: created.id,
        axis_key: '[["colour","red"]]'
      });
      const grandchild = entity({
        parent_id: child.id,
        variant_definition_id: created.id,
        axis_key: '[["size","m"]]'
      });
      for (const item of [webOnly, printOnly, shared, unassigned, child, grandchild]) {
        await db.entities.createEntity(item);
      }
      await db.catalogs.addToCatalog(workspace, webOnly.id, 'web', now);
      await db.catalogs.addToCatalog(workspace, printOnly.id, 'print', now);
      await db.catalogs.addToCatalog(workspace, shared.id, 'web', now);
      await db.catalogs.addToCatalog(workspace, shared.id, 'print', now);

      const channel: ChannelDb = {
        workspace_id: workspace,
        code: 'shop',
        label: 'Shop',
        locale_codes: [],
        catalog_code: 'web',
        category_trees: [],
        syndication_level: 2,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      };
      const admin: Access = { isAdmin: true, grants: [] };
      const printReader: Access = {
        isAdmin: false,
        grants: [{ capabilities: ['data.view'], scope: { catalogs: ['print'] } }]
      };
      const levels = async (target: ChannelDb, access: Access) =>
        Object.fromEntries(
          (await flattenToLevel(db, target, '', access)).map(row => [row.entity_id, row.level])
        );

      expect(await levels(channel, admin)).toEqual({ [webOnly.id]: 0, [grandchild.id]: 2 });
      expect(await levels(channel, printReader)).toEqual({ [grandchild.id]: 2 });

      const workspaceChannel = { ...channel, catalog_code: null };
      expect(await levels(workspaceChannel, admin)).toEqual({
        [webOnly.id]: 0,
        [printOnly.id]: 0,
        [unassigned.id]: 0,
        [grandchild.id]: 2
      });
      expect(await levels(workspaceChannel, printReader)).toEqual({
        [printOnly.id]: 0,
        [grandchild.id]: 2
      });
    });

    it('stores the level a channel syndicates', async () => {
      await db.locales.createLocale({
        workspace_id: 'default',
        code: 'en',
        label: 'English',
        fallback_code: null,
        enabled: true,
        created_at: now
      });
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['en'],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });
      expect((await db.locales.getChannel('default', 'web'))?.syndication_level).toBeNull();

      expect(await db.locales.setChannelSyndicationLevel('default', 'web', 2)).toBe(true);
      expect((await db.locales.getChannel('default', 'web'))?.syndication_level).toBe(2);
      expect((await db.locales.listChannels('default'))[0]?.syndication_level).toBe(2);
      expect(await db.locales.setChannelSyndicationLevel('default', 'web', null)).toBe(true);
      expect(await db.locales.setChannelSyndicationLevel('default', 'missing', 1)).toBe(false);
    });
  });
}

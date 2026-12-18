import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  describe.skipIf(skip)(`requirements (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let attributeId: string;
    let typeId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      attributeId = randomUUID();
      typeId = randomUUID();
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text',
        config: {},
        scope_kind: 'global',
        scope_id: null,
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui', 'rule:*', '*'],
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now
      });
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });
    });

    afterEach(() => dispose());

    it('replaces the requirements of one owner and leaves others alone', async () => {
      await db.requirements.setRequirements('default', 'entity_type', typeId, [
        { channel: 'web', attribute_id: attributeId }
      ]);
      await db.requirements.setRequirements('default', 'family', 'f1', [
        { channel: 'web', attribute_id: attributeId },
        { channel: 'web', attribute_id: attributeId }
      ]);
      expect(await db.requirements.listRequirements('default')).toHaveLength(2);

      await db.requirements.setRequirements('default', 'family', 'f1', []);
      const left = await db.requirements.listRequirements('default');
      expect(left).toEqual([
        {
          workspace_id: 'default',
          owner_kind: 'entity_type',
          owner_id: typeId,
          channel: 'web',
          attribute_id: attributeId
        }
      ]);

      await db.requirements.deleteRequirements('default', 'entity_type', typeId);
      expect(await db.requirements.listRequirements('default')).toEqual([]);
    });

    it('refuses unknown channels and attributes', async () => {
      expect(
        await codeOf(
          db.requirements.setRequirements('default', 'family', 'f1', [
            { channel: 'nope', attribute_id: attributeId }
          ])
        )
      ).toBe('foreign');
      expect(
        await codeOf(
          db.requirements.setRequirements('default', 'family', 'f1', [
            { channel: 'web', attribute_id: randomUUID() }
          ])
        )
      ).toBe('foreign');
    });

    it('stores required documents per owner, channel and role', async () => {
      const [role] = await db.assetLinks.listRoles('default');
      const key = { channel: 'web', role_code: role!.code };
      await db.requirements.setDocumentRequirements('default', 'entity_type', typeId, [key]);
      await db.requirements.setDocumentRequirements('default', 'family', 'f1', [key, key]);
      expect(await db.requirements.listDocumentRequirements('default')).toHaveLength(2);

      await db.requirements.setDocumentRequirements('default', 'family', 'f1', []);
      expect(await db.requirements.listDocumentRequirements('default')).toEqual([
        { workspace_id: 'default', owner_kind: 'entity_type', owner_id: typeId, ...key }
      ]);

      expect(
        await codeOf(
          db.requirements.setDocumentRequirements('default', 'family', 'f1', [
            { channel: 'nope', role_code: role!.code }
          ])
        )
      ).toBe('foreign');
      expect(
        await codeOf(
          db.requirements.setDocumentRequirements('default', 'family', 'f1', [
            { channel: 'web', role_code: 'nope' }
          ])
        )
      ).toBe('foreign');

      await db.requirements.deleteDocumentRequirements('default', 'entity_type', typeId);
      expect(await db.requirements.listDocumentRequirements('default')).toEqual([]);
    });

    it('removes a required document with its role', async () => {
      const [role] = await db.assetLinks.listRoles('default');
      await db.requirements.setDocumentRequirements('default', 'family', 'f1', [
        { channel: 'web', role_code: role!.code }
      ]);
      await db.assetLinks.deleteRole('default', role!.code);
      expect(await db.requirements.listDocumentRequirements('default')).toEqual([]);
    });

    it('stores scope on attributes and groups', async () => {
      await db.attributes.setAttributeScope(
        'default',
        attributeId,
        { scope_kind: 'entity_type', scope_id: typeId },
        now
      );
      expect((await db.attributes.getAttribute('default', attributeId))?.scope_id).toBe(typeId);
      await db.attributes.setAttributeScope(
        'default',
        attributeId,
        { scope_kind: 'global', scope_id: null },
        now
      );
      expect((await db.attributes.getAttribute('default', attributeId))?.scope_kind).toBe('global');
      expect(
        await codeOf(
          db.attributes.setAttributeScope(
            'default',
            attributeId,
            { scope_kind: 'family', scope_id: null },
            now
          )
        )
      ).not.toBeNull();
    });
  });
}

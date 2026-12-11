import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type {
  ImportFingerprintDb,
  ImportSourceDb
} from '../../domain/importSources/db/importSourcesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-01-02T12:00:00.000Z');

const newSource = (overrides: Partial<ImportSourceDb> = {}): ImportSourceDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'erp',
  name: 'ERP',
  match_column: 'Item',
  match_system: 'erp',
  columns: [
    { column: 'Name', attribute_id: 'a1', locale: 'en', channel: '*' },
    {
      column: 'Colour',
      attribute_id: 'a2',
      locale: '*',
      channel: '*',
      value_map: { RD: 'red' }
    }
  ],
  create_spec: null,
  created_at: now,
  updated_at: now,
  ...overrides
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`import sources (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const entity = async () => {
      const entityTypeId = randomUUID();
      const familyId = randomUUID();
      await db.entities.createEntityType({
        id: entityTypeId,
        workspace_id: 'default',
        code: `type_${entityTypeId.slice(0, 8)}`,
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
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: 'default',
        entity_type_id: entityTypeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      };
      await db.entities.createEntity(created);
      return created.id;
    };

    it('stores, lists, updates and deletes sources', async () => {
      const erp = newSource();
      const plm = newSource({
        code: 'plm',
        name: 'A PLM',
        create_spec: {
          entity_type_id: 't',
          family_id: 'f',
          catalog_codes: ['web']
        }
      });
      await db.importSources.createSource(erp);
      await db.importSources.createSource(plm);

      expect(await db.importSources.getSource('default', erp.id)).toEqual(erp);
      expect((await db.importSources.listSources('default')).map(s => s.code)).toEqual([
        'plm',
        'erp'
      ]);
      expect(await db.importSources.listSources('other')).toEqual([]);
      expect(await db.importSources.getSource('other', erp.id)).toBeNull();

      const updated = {
        ...erp,
        name: 'Renamed',
        match_column: 'SKU',
        columns: [{ column: 'Title', attribute_id: 'a3', locale: '*', channel: '*' }],
        create_spec: plm.create_spec,
        updated_at: later
      };
      expect(await db.importSources.updateSource({ ...updated, code: 'ignored' })).toBe(true);
      expect(await db.importSources.getSource('default', erp.id)).toEqual(updated);
      expect(await db.importSources.updateSource(newSource({ code: 'gone' }))).toBe(false);

      expect(await db.importSources.deleteSource('default', erp.id)).toBe(true);
      expect(await db.importSources.deleteSource('default', erp.id)).toBe(false);
      expect(await db.importSources.getSource('default', erp.id)).toBeNull();
    });

    it('keeps codes unique per workspace', async () => {
      await db.importSources.createSource(newSource());
      expect(await codeOf(db.importSources.createSource(newSource()))).toBe('unique');
      await db.importSources.createSource(newSource({ workspace_id: 'other' }));
    });

    it('stores one fingerprint per source and record key', async () => {
      const first = await entity();
      const second = await entity();
      const fingerprint: ImportFingerprintDb = {
        workspace_id: 'default',
        source: 'import:erp',
        record_key: 'E-1',
        entity_id: first,
        hash: 'abc',
        run_id: 'run-1',
        updated_at: now
      };
      expect(await db.importSources.getFingerprint('default', 'import:erp', 'E-1')).toBeNull();
      await db.importSources.putFingerprint(fingerprint);
      await db.importSources.putFingerprint({
        ...fingerprint,
        source: 'import'
      });
      expect(await db.importSources.getFingerprint('default', 'import:erp', 'E-1')).toEqual(
        fingerprint
      );

      const replaced = {
        ...fingerprint,
        entity_id: second,
        hash: 'def',
        run_id: null
      };
      await db.importSources.putFingerprint({ ...replaced, updated_at: later });
      expect(await db.importSources.getFingerprint('default', 'import:erp', 'E-1')).toEqual({
        ...replaced,
        updated_at: later
      });

      expect(await db.importSources.deleteFingerprints('default', 'import:erp')).toBe(1);
      expect(await db.importSources.getFingerprint('default', 'import:erp', 'E-1')).toBeNull();
      expect(await db.importSources.getFingerprint('default', 'import', 'E-1')).not.toBeNull();
    });

    it('drops the fingerprints of a deleted record', async () => {
      const id = await entity();
      await db.importSources.putFingerprint({
        workspace_id: 'default',
        source: 'import',
        record_key: 'E-1',
        entity_id: id,
        hash: 'abc',
        run_id: null,
        updated_at: now
      });
      await db.core.transaction(tx => tx.entities.deleteEntity('default', id));
      expect(await db.importSources.getFingerprint('default', 'import', 'E-1')).toBeNull();
    });
  });
}

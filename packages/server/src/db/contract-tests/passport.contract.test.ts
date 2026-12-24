import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import type { PassportGrantDb } from '../../domain/passports/db/passportDatabase';
import { databases } from './databases';

const NO_LINK = {
  gtin_attribute: null,
  batch_attribute: null,
  serial_attribute: null,
  target_template: null,
  serial_items: false
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`passports (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'dpp',
        label: 'Passport',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: new Date('2026-01-01T12:00:00.000Z')
      });
    });

    afterEach(() => dispose());

    it('sets, changes, lists and removes the settings of a channel', async () => {
      expect(await db.passports.getPassport('default', 'dpp')).toBeNull();

      await db.passports.setPassport('default', { channel_code: 'dpp', public: false, ...NO_LINK });
      expect(await db.passports.getPassport('default', 'dpp')).toEqual({
        channel_code: 'dpp',
        public: false,
        ...NO_LINK
      });

      const link = {
        gtin_attribute: 'gtin',
        batch_attribute: 'batch',
        serial_attribute: null,
        target_template: 'https://brand.example/p/{gtin}',
        serial_items: true
      };
      await db.passports.setPassport('default', { channel_code: 'dpp', public: true, ...link });
      expect(await db.passports.listPassports('default')).toEqual([
        { channel_code: 'dpp', public: true, ...link }
      ]);

      expect(await db.passports.removePassport('default', 'dpp')).toBe(true);
      expect(await db.passports.removePassport('default', 'dpp')).toBe(false);
      expect(await db.passports.listPassports('default')).toEqual([]);
    });

    it.skipIf(driver !== 'sqlite')('pages the serial items of a record along an index', () => {
      const raw = (
        db.lots as unknown as {
          db: { prepare: (sql: string) => { all: (...params: string[]) => { detail: string }[] } };
        }
      ).db;
      const plan = raw
        .prepare(
          `EXPLAIN QUERY PLAN SELECT * FROM lot WHERE workspace_id = ? AND entity_id = ?
           AND kind = ? AND status = ? AND id > ? ORDER BY id LIMIT 100`
        )
        .all('default', 'record', 'serial', 'active', 'a')
        .map(({ detail }) => detail);
      expect(plan).toEqual([expect.stringContaining('USING INDEX lot_entity_page_idx')]);
    });

    it('keeps, finds, uses and revokes access grants', async () => {
      const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));
      const grant = (id: string, change: Partial<PassportGrantDb> = {}): PassportGrantDb => ({
        id,
        workspace_id: 'default',
        channel_code: 'dpp',
        name: 'Repairs Ltd',
        audience: 'repair',
        record_ids: [],
        code_hash: `hash-${id}`,
        prefix: 'hpa_abc',
        created_at: at(0),
        created_by: null,
        expires_at: at(50),
        last_used_at: null,
        revoked_at: null,
        ...change
      });
      const second = grant('g2', { created_at: at(1), record_ids: ['r1', 'r2'] });
      await db.passports.createGrant(grant('g1'));
      await db.passports.createGrant(second);
      expect(await db.passports.listGrants('default', 'dpp')).toEqual([second, grant('g1')]);
      expect(await db.passports.listGrants('default', 'other')).toEqual([]);
      expect(await db.passports.getGrantByHash('hash-g2')).toEqual(second);
      expect(await db.passports.getGrantByHash('nope')).toBeNull();
      await expect(
        db.passports.createGrant(grant('g3', { code_hash: 'hash-g1' }))
      ).rejects.toSatisfy(error => error instanceof DatabaseError && error.code === 'unique');

      const usedAt = async () => (await db.passports.getGrantByHash('hash-g1'))?.last_used_at;
      await db.passports.recordGrantUse('g1', at(2));
      expect(await usedAt()).toEqual(at(2));
      await db.passports.recordGrantUse('g1', new Date(at(2).getTime() + 1000));
      expect(await usedAt()).toEqual(at(2));
      await db.passports.recordGrantUse('g1', at(3));
      expect(await usedAt()).toEqual(at(3));

      expect(await db.passports.revokeGrant('default', 'other', 'g2', at(4))).toBeNull();
      expect(await db.passports.revokeGrant('default', 'dpp', 'g2', at(4))).toEqual({
        ...second,
        revoked_at: at(4)
      });
      expect(await db.passports.revokeGrant('default', 'dpp', 'g2', at(5))).toBeNull();

      await db.locales.deleteChannel('default', 'dpp');
      expect(await db.passports.getGrantByHash('hash-g1')).toBeNull();
    });

    it('refuses an unknown channel and goes with a deleted one', async () => {
      await expect(
        db.passports.setPassport('default', { channel_code: 'nope', public: true, ...NO_LINK })
      ).rejects.toSatisfy(error => error instanceof DatabaseError && error.code === 'foreign');

      await db.passports.setPassport('default', { channel_code: 'dpp', public: true, ...NO_LINK });
      await db.locales.deleteChannel('default', 'dpp');
      expect(await db.passports.listPassports('default')).toEqual([]);
    });
  });
}

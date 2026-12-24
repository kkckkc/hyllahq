import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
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

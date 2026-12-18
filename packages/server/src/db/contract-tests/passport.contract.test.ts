import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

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

      await db.passports.setPassport('default', { channel_code: 'dpp', public: false });
      expect(await db.passports.getPassport('default', 'dpp')).toEqual({
        channel_code: 'dpp',
        public: false
      });

      await db.passports.setPassport('default', { channel_code: 'dpp', public: true });
      expect(await db.passports.listPassports('default')).toEqual([
        { channel_code: 'dpp', public: true }
      ]);

      expect(await db.passports.removePassport('default', 'dpp')).toBe(true);
      expect(await db.passports.removePassport('default', 'dpp')).toBe(false);
      expect(await db.passports.listPassports('default')).toEqual([]);
    });

    it('refuses an unknown channel and goes with a deleted one', async () => {
      await expect(
        db.passports.setPassport('default', { channel_code: 'nope', public: true })
      ).rejects.toSatisfy(error => error instanceof DatabaseError && error.code === 'foreign');

      await db.passports.setPassport('default', { channel_code: 'dpp', public: true });
      await db.locales.deleteChannel('default', 'dpp');
      expect(await db.passports.listPassports('default')).toEqual([]);
    });
  });
}

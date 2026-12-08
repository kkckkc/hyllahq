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

const catalog = (code: string) => ({
  workspace_id: 'default',
  code,
  label: code,
  created_at: now
});

const channel = (code: string, catalog_code: string | null) => ({
  workspace_id: 'default',
  code,
  label: code,
  catalog_code,
  category_trees: [],
  locale_codes: [],
  syndication_level: null,
  created_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`catalogs (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('stores, updates and lists catalogs', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      await db.catalogs.createCatalog(catalog('norway'));

      expect(await db.catalogs.getCatalog('default', 'sweden')).toEqual(catalog('sweden'));
      expect(await db.catalogs.getCatalog('default', 'finland')).toBeNull();
      expect((await db.catalogs.listCatalogs('default')).map(c => c.code)).toEqual([
        'norway',
        'sweden'
      ]);

      expect(await db.catalogs.updateCatalog('default', 'sweden', { label: 'Sverige' })).toBe(true);
      expect((await db.catalogs.getCatalog('default', 'sweden'))?.label).toBe('Sverige');
      expect(await db.catalogs.updateCatalog('default', 'finland', { label: 'x' })).toBe(false);
    });

    it('rejects a duplicate code', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      expect(await codeOf(db.catalogs.createCatalog(catalog('sweden')))).toBe('unique');
    });

    it('is in use while a channel belongs to it', async () => {
      await db.catalogs.createCatalog(catalog('sweden'));
      await db.locales.createChannel(channel('web', 'sweden'));
      await db.locales.createChannel(channel('print', null));

      expect((await db.locales.getChannel('default', 'web'))?.catalog_code).toBe('sweden');
      expect((await db.locales.getChannel('default', 'print'))?.catalog_code).toBeNull();
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);

      await db.locales.updateChannel('default', 'web', {
        label: 'web',
        catalog_code: null,
        category_trees: [],
        locale_codes: [],
        syndication_level: null
      });
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
      expect(await db.catalogs.deleteCatalog('default', 'sweden')).toBe(true);
      expect(await db.catalogs.deleteCatalog('default', 'sweden')).toBe(false);
    });
  });
}

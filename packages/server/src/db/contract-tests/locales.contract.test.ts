import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fallbackChain } from '../../domain/locales/db/localesDatabase';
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

const locale = (code: string, fallback_code: string | null = null) => ({
  workspace_id: 'default',
  code,
  label: code,
  fallback_code,
  created_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`locales and channels (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('stores locales and follows their fallbacks', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      await db.locales.createLocale(locale('sv-FI', 'sv-SE'));

      expect(await db.locales.getLocale('default', 'sv-FI')).toEqual(locale('sv-FI', 'sv-SE'));
      expect(await db.locales.getLocale('default', 'de')).toBeNull();
      const all = await db.locales.listLocales('default');
      expect(all.map(l => l.code)).toEqual(['en', 'sv-FI', 'sv-SE']);
      expect(fallbackChain(all, 'sv-FI')).toEqual(['sv-SE', 'en']);
      expect(fallbackChain(all, 'en')).toEqual([]);
      expect(fallbackChain(all, 'de')).toEqual([]);
    });

    it('rejects duplicate codes and unknown fallbacks', async () => {
      await db.locales.createLocale(locale('en'));
      expect(await codeOf(db.locales.createLocale(locale('en')))).toBe('unique');
      expect(await codeOf(db.locales.createLocale(locale('sv-SE', 'missing')))).toBe('foreign');
    });

    it('stores channels with their locales', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['sv-SE', 'en'],
        syndication_level: null,
        created_at: now
      });

      const channel = await db.locales.getChannel('default', 'web');
      expect(channel?.locale_codes).toEqual(['en', 'sv-SE']);
      expect((await db.locales.listChannels('default')).map(c => c.code)).toEqual(['web']);
      expect(await db.locales.getChannel('default', 'print')).toBeNull();
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.locales.createChannel({
              workspace_id: 'default',
              code: 'print',
              label: 'Print',
              locale_codes: ['de'],
              syndication_level: null,
              created_at: now
            })
          )
        )
      ).toBe('foreign');
      expect(await db.locales.getChannel('default', 'print')).toBeNull();
    });
  });
}

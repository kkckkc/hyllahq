import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { fallbackChain } from './db/localesDatabase';
import { seedDemoLocales } from './demoLocales';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
});

afterEach(() => db.core.close());

describe('seedDemoLocales', () => {
  it('adds locales with fallbacks and channels, once', async () => {
    expect(await seedDemoLocales(db)).toEqual({ locales: 3, channels: 2 });
    expect(await seedDemoLocales(db)).toEqual({ locales: 0, channels: 0 });

    const locales = await db.locales.listLocales('default');
    expect(fallbackChain(locales, 'sv-FI')).toEqual(['sv-SE', 'en']);
    expect((await db.locales.getChannel('default', 'print'))?.locale_codes).toEqual([
      'en',
      'sv-SE'
    ]);
  });
});

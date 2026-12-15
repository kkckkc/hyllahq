import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { createSqliteDatabase } from '../sqliteDatabase';
import { databases } from './databases';

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`core (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(async () => {
      await dispose();
    });

    it('answers a ping', async () => {
      await expect(db.core.ping()).resolves.toBeUndefined();
    });

    it.skipIf(driver !== 'postgres')(
      'reads a consistent snapshot during concurrent writes',
      async () => {
        await checkConcurrentSnapshot(db);
      }
    );

    it('answers a ping inside a transaction', async () => {
      await db.core.transaction(async tx => {
        await expect(tx.core.ping()).resolves.toBeUndefined();
      });
    });
  });
}

const checkConcurrentSnapshot = async (db: DatabaseAdapter) => {
  const locale = {
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  };
  await db.locales.createLocale(locale);
  await db.core.readSnapshot(async snapshot => {
    expect((await snapshot.locales.getLocale('default', 'en'))?.label).toBe('English');
    await db.core.transaction(tx =>
      tx.locales.updateLocale('default', 'en', {
        label: 'Updated',
        fallback_code: null,
        enabled: true
      })
    );
    expect((await snapshot.locales.getLocale('default', 'en'))?.label).toBe('English');
  });
  expect((await db.locales.getLocale('default', 'en'))?.label).toBe('Updated');
};

it('reads a SQLite WAL snapshot while another transaction commits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hyllahq-snapshot-'));
  const db = createSqliteDatabase(join(directory, 'release.db'));
  try {
    await checkConcurrentSnapshot(db);
  } finally {
    await db.core.close();
    await rm(directory, { recursive: true, force: true });
  }
});

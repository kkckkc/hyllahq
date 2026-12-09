import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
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

    it('answers a ping inside a transaction', async () => {
      await db.core.transaction(async tx => {
        await expect(tx.core.ping()).resolves.toBeUndefined();
      });
    });
  });
}

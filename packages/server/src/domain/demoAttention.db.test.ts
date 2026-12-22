import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../db/database';
import { seededTestDatabase } from '../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from './attributes/demoAttributes';
import { seedDemoUsers } from './auth/demoUsers';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { seedDemoEntities } from './entities/demoEntities';
import { seedDemoEntityTypes } from './entities/demoEntityTypes';
import { seedDemoLocales } from './locales/demoLocales';
import { seedDemoAttention } from './demoAttention';

let db: DatabaseAdapter;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
  await seedDemoEntityTypes(seeded);
  await seedDemoEntities(seeded, 'default', 'test');
  await seedDemoUsers(seeded, argon2PasswordHasher);
});

beforeEach(async () => {
  db = await createDatabase();
});

afterEach(() => db.core.close());

describe('seedDemoAttention', () => {
  it('opens conflicts and a pending change request', async () => {
    const counts = await seedDemoAttention(db);
    expect(counts).toMatchObject({ conflicts: 3, requests: 1 });
    expect(await db.conflicts.listConflicts('default', { status: 'open' })).toHaveLength(3);
    const pending = await db.changeRequests.listRequests('default', {
      status: 'pending',
      viewer: 'nobody'
    });
    expect(pending).toHaveLength(1);
  });
});

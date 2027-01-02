import { afterEach, beforeEach, expect, it } from 'vitest';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { loadServerConfig } from '../../config';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { createAdminUser } from '../auth/createAdminUser';
import { seedDemoEntities } from '../entities/demoEntities';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoReleases } from './demoReleases';
import { publicationOf } from './publicationPlan';
import { releaseState } from './releaseState';

let db: DatabaseAdapter;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
  await seedDemoEntityTypes(seeded);
  await seedDemoEntities(seeded);
  await createAdminUser(seeded, argon2PasswordHasher, {
    username: 'admin',
    password: 'orange-kettle-42'
  });
});

beforeEach(async () => {
  db = await createDatabase();
});

afterEach(() => db.core.close());

// Checking and publishing releases for the full demo catalog can exceed 5 s on PostgreSQL in CI.
it('leaves releases that have come differently far, once', { timeout: 20_000 }, async () => {
  const env = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
  const admin = (await db.auth.getUserByUsername('admin'))!;
  expect(await seedDemoReleases(db, env, admin)).toEqual({ targets: 3, releases: 5 });

  const states: Record<string, string> = {};
  for (const { id, name } of await db.releases.listReleases('default', { limit: 10, offset: 0 })) {
    const parts = await db.releases.listParts('default', [id]);
    states[name] = releaseState(parts.map(part => publicationOf(part)!));
  }
  expect(states).toEqual({
    'Autumn assortment': 'published',
    'Winter collection': 'published',
    Clearance: 'cancelled',
    'Spring launch': 'scheduled',
    'Full range': 'checked'
  });

  expect(await seedDemoReleases(db, env, admin)).toEqual({ targets: 0, releases: 0 });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntities } from '../entities/demoEntities';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoRequirements } from './demoRequirements';

let db: DatabaseAdapter;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
  await seedDemoEntityTypes(seeded);
  await seedDemoEntities(seeded, 'default', 'test');
});

beforeEach(async () => {
  db = await createDatabase();
});

afterEach(() => db.core.close());

describe('seedDemoRequirements', () => {
  it('requires attributes per channel and scores the demo records', async () => {
    const added = await seedDemoRequirements(db);
    expect(added).toBeGreaterThan(0);
    expect(await db.requirements.listRequirements('default')).toHaveLength(added);

    const overview = await db.completeness.overview('default', {});
    expect(overview.map(row => `${row.channel}/${row.locale}`)).toContain('web/sv-SE');
    expect(overview.some(row => row.complete > 0)).toBe(true);
    expect(overview.some(row => row.filled < row.required)).toBe(true);
  });

  it('does nothing when requirements exist', async () => {
    await seedDemoRequirements(db);
    expect(await seedDemoRequirements(db)).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { checkMapping } from '../transfers/importMapping';
import { seedDemoImportSources } from './demoImportSources';

let db: DatabaseAdapter;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
  await seedDemoEntityTypes(seeded);
});

beforeEach(async () => {
  db = await createDatabase();
});

afterEach(() => db.core.close());

describe('seedDemoImportSources', () => {
  it('adds a source whose mapping an import accepts, once', async () => {
    expect(await seedDemoImportSources(db)).toBe(1);
    expect(await seedDemoImportSources(db)).toBe(0);
    const [source, ...others] = await db.importSources.listSources('default');
    expect(others).toEqual([]);
    expect(source).toMatchObject({ code: 'erp', match_system: 'erp' });
    await expect(
      checkMapping(db, 'default', {
        match: { column: source!.match_column, system: source!.match_system },
        columns: source!.columns,
        create: source!.create_spec
      })
    ).resolves.not.toThrow();
  });
});

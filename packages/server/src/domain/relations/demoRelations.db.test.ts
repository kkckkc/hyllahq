import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntities } from '../entities/demoEntities';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoRelations } from './demoRelations';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
  await seedDemoLocales(db);
  await seedDemoAttributes(db);
  await seedDemoEntityTypes(db);
  await seedDemoEntities(db);
});

afterEach(() => db.core.close());

describe('seedDemoRelations', () => {
  it('adds the association, bundle and kit types and links some products', async () => {
    const seeded = await seedDemoRelations(db);
    expect(seeded.types).toBe(5);
    expect(seeded.relations).toBeGreaterThan(0);

    const types = await db.relations.listTypes('default');
    expect(types.map(type => type.code)).toEqual([
      'cross_sell',
      'accessory',
      'replacement',
      'bundle',
      'kit'
    ]);
    const kit = types.find(type => type.code === 'kit');
    expect(kit?.fields.map(field => field.key)).toEqual(['quantity']);
    expect(kit?.acyclic).toBe(true);

    for (const type of types) {
      expect((await db.relations.listByType('default', type.code)).length).toBeGreaterThan(0);
    }
    const kits = await db.relations.listByType('default', 'kit');
    expect(kits.length).toBeGreaterThan(0);
    for (const relation of kits) expect(relation.data['quantity']).toBeGreaterThanOrEqual(1);
  });

  it('does nothing when types exist', async () => {
    await seedDemoRelations(db);
    expect(await seedDemoRelations(db)).toEqual({ types: 0, relations: 0 });
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { seedDemoEntities } from '../entities/demoEntities';
import { seedDemoEntityTypes } from '../entities/demoEntityTypes';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoCategories } from './demoCategories';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
  await seedDemoLocales(db);
  await seedDemoAttributes(db);
  await seedDemoEntityTypes(db);
  await seedDemoEntities(db);
});

afterEach(() => db.core.close());

describe('seedDemoCategories', () => {
  it('adds a master tree and two channel trees and places the active products', async () => {
    const seeded = await seedDemoCategories(db);
    expect(seeded).toEqual({ trees: 3, categories: 40 });

    const trees = await db.categories.listTrees('default');
    expect(trees.map(tree => `${tree.code}:${tree.kind}:${tree.catalog_code}`)).toEqual(
      expect.arrayContaining(['print:channel:null', 'web:channel:null', 'master:master:null'])
    );
    expect((await db.locales.getChannel('default', 'web'))?.category_trees).toEqual([
      { tree_code: 'web', role: 'navigation' }
    ]);

    const product = await db.entities.getEntityTypeByCode('default', 'product');
    const roots = (
      await db.entities.listEntities('default', { entity_type_id: product!.id })
    ).filter(entity => entity.parent_id === null && entity.status === 'active');
    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) {
      const placed = await db.categories.listForEntity('default', root.id);
      expect(new Set(placed.map(category => category.tree_code))).toEqual(
        new Set(['master', 'web', 'print'])
      );
    }
  });

  it('does nothing when trees exist', async () => {
    await seedDemoCategories(db);
    expect(await seedDemoCategories(db)).toEqual({ trees: 0, categories: 0 });
  });
});

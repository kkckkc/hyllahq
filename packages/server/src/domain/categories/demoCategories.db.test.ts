import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { demoProducts } from '../entities/demoProducts';
import { createEntityTypeWithDefaultFamily } from '../entities/entityTypeService';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoCategories } from './demoCategories';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
  await seedDemoLocales(db);
});

afterEach(() => db.core.close());

describe('seedDemoCategories', () => {
  it('adds a master tree and two channel trees and places the active products', async () => {
    const products = await db.core.transaction(async tx => {
      const { entityType, family } = await createEntityTypeWithDefaultFamily(tx, {
        workspaceId: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        baseGroupIds: [],
        assetRoles: null
      });
      const now = new Date();
      const products = [];
      for (const { erpId, status } of demoProducts) {
        const id = randomUUID();
        await tx.entities.createEntity({
          id,
          workspace_id: 'default',
          entity_type_id: entityType.id,
          family_id: family.id,
          parent_id: null,
          variant_definition_id: null,
          axis_key: null,
          status,
          created_at: now,
          updated_at: now
        });
        await tx.externalIdentifiers.add({
          workspace_id: 'default',
          system: 'erp',
          id: erpId,
          entity_id: id,
          created_at: now
        });
        products.push({ id, status });
      }
      return products;
    });

    const seeded = await seedDemoCategories(db);
    expect(seeded).toEqual({ trees: 3, categories: 40 });

    const trees = await db.categories.listTrees('default');
    expect(trees.map(tree => `${tree.code}:${tree.kind}:${tree.catalog_code}`)).toEqual(
      expect.arrayContaining(['print:channel:null', 'web:channel:null', 'master:master:null'])
    );
    expect((await db.locales.getChannel('default', 'web'))?.category_trees).toEqual([
      { tree_code: 'web', role: 'navigation' }
    ]);

    expect(products.some(product => product.status === 'active')).toBe(true);
    for (const { id, status } of products) {
      const placed = await db.categories.listForEntity('default', id);
      expect(new Set(placed.map(category => category.tree_code))).toEqual(
        new Set(status === 'active' ? ['master', 'web', 'print'] : [])
      );
    }
  });

  it('does nothing when trees exist', async () => {
    await seedDemoCategories(db);
    expect(await seedDemoCategories(db)).toEqual({ trees: 0, categories: 0 });
  });
});

import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { demoProducts, type SeedDataset, testProducts } from '../entities/demoProducts';

type DemoCategory = {
  code: string;
  label: string;
  children?: readonly DemoCategory[];
};

const apparel = [
  { code: 'tops', label: 'Tops' },
  { code: 'outerwear', label: 'Outerwear' }
];
const outdoors = [
  { code: 'packs', label: 'Packs and bags' },
  { code: 'drinkware', label: 'Drinkware' },
  { code: 'camping', label: 'Camp cookware' }
];
const home = [
  { code: 'tools', label: 'Garden tools' },
  { code: 'storage', label: 'Storage' }
];
const pantry = [
  { code: 'snacks', label: 'Snacks' },
  { code: 'drinks', label: 'Tea and drinks' }
];

const trees = [
  {
    code: 'master',
    label: 'Master taxonomy',
    kind: 'master',
    categories: [
      { code: 'apparel', label: 'Apparel', children: apparel },
      { code: 'outdoor', label: 'Outdoor gear', children: outdoors },
      { code: 'home', label: 'Home and garden', children: home },
      { code: 'pantry', label: 'Pantry', children: pantry }
    ]
  },
  {
    code: 'web',
    label: 'Web shop',
    kind: 'channel',
    categories: [
      { code: 'new_in', label: 'New in' },
      {
        code: 'clothing',
        label: 'Clothing',
        children: [...apparel, { code: 'tshirts', label: 'T-shirts' }]
      },
      { code: 'trail_shop', label: 'On the trail', children: outdoors },
      { code: 'for_the_home', label: 'For the home', children: home },
      { code: 'food_and_drink', label: 'Food and drink', children: pantry }
    ]
  },
  {
    code: 'print',
    label: 'Print catalogue',
    kind: 'channel',
    categories: [
      { code: 'wear', label: 'What to wear', children: apparel },
      { code: 'trip', label: 'Trip essentials', children: outdoors },
      {
        code: 'household',
        label: 'The household',
        children: [...home, ...pantry]
      }
    ]
  }
] as const;

/** Adds demo trees and classifies active demo products. Seed the channels and entities first. */
export const seedDemoCategories = async (
  db: DatabaseAdapter,
  workspaceId = 'default',
  dataset: SeedDataset = 'demo'
) =>
  db.core.transaction(async tx => {
    if ((await tx.categories.listTrees(workspaceId)).length > 0) return { trees: 0, categories: 0 };

    const now = new Date();
    const ids = new Map<string, string>();
    let categories = 0;
    const addCategories = async (
      treeCode: string,
      list: readonly DemoCategory[],
      parentId: string | null
    ) => {
      for (const [index, item] of list.entries()) {
        const id = randomUUID();
        await tx.categories.createCategory({
          workspace_id: workspaceId,
          id,
          tree_code: treeCode,
          parent_id: parentId,
          code: item.code,
          label: item.label,
          sort_order: index,
          external_id: null,
          retired_at: null,
          rule: null,
          created_at: now
        });
        ids.set(`${treeCode}/${item.code}`, id);
        categories++;
        if (item.children) await addCategories(treeCode, item.children, id);
      }
    };

    for (const tree of trees) {
      await tx.categories.createTree({
        workspace_id: workspaceId,
        code: tree.code,
        label: tree.label,
        kind: tree.kind,
        catalog_code: null,
        source: null,
        source_version: null,
        source_hash: null,
        retire_old_ids_on: null,
        created_at: now
      });
      await addCategories(tree.code, tree.categories, null);
      const channel = await tx.locales.getChannel(workspaceId, tree.code);
      if (tree.kind === 'channel' && channel) {
        await tx.locales.updateChannel(workspaceId, channel.code, {
          ...channel,
          category_trees: [...channel.category_trees, { tree_code: tree.code, role: 'navigation' }]
        });
      }
    }

    const products = dataset === 'test' ? testProducts : demoProducts;
    for (const [index, demo] of products.entries()) {
      if (demo.status !== 'active') continue;
      const id = await tx.externalIdentifiers.findEntityId(workspaceId, 'erp', demo.erpId);
      if (!id) continue;
      const webCategory = demo.name.startsWith('Everyday T-shirt') ? 'tshirts' : demo.category;
      const placements = [
        `master/${demo.category}`,
        `web/${webCategory}`,
        `print/${demo.category}`
      ];
      if (index % 5 === 1) placements.push('web/new_in');
      for (const placement of placements) {
        await tx.categories.addToCategory(workspaceId, id, ids.get(placement)!, now);
      }
    }
    return { trees: trees.length, categories };
  });

import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';

type DemoCategory = { code: string; label: string; children?: DemoCategory[] };

const masterCategories: DemoCategory[] = [
  {
    code: 'apparel',
    label: 'Apparel',
    children: [
      { code: 'tops', label: 'Tops' },
      { code: 'bottoms', label: 'Bottoms' }
    ]
  },
  {
    code: 'home',
    label: 'Home and garden',
    children: [
      { code: 'tools', label: 'Tools' },
      { code: 'storage', label: 'Storage' }
    ]
  }
];

const webCategories: DemoCategory[] = [
  { code: 'new_in', label: 'New in' },
  {
    code: 'clothing',
    label: 'Clothing',
    children: [{ code: 'tshirts', label: 'T-shirts' }]
  },
  { code: 'for_the_home', label: 'For the home' }
];

/** Which categories the root products of each family are placed in, by `tree/code`. */
const placements: Record<string, string[]> = {
  apparel: ['master/tops', 'web/clothing', 'web/new_in'],
  default: ['master/tools', 'web/for_the_home']
};

/**
 * Adds a master taxonomy and a web shop tree, and places the demo products in both. Does nothing
 * when the workspace already has category trees. Seed the channels and entities first.
 */
export const seedDemoCategories = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.categories.listTrees(workspaceId)).length > 0) return { trees: 0, categories: 0 };

    const now = new Date();
    const channel = await tx.locales.getChannel(workspaceId, 'web');
    const ids = new Map<string, string>();
    let categories = 0;

    const addCategories = async (
      treeCode: string,
      list: DemoCategory[],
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
          created_at: now
        });
        ids.set(`${treeCode}/${item.code}`, id);
        categories++;
        await addCategories(treeCode, item.children ?? [], id);
      }
    };

    await tx.categories.createTree({
      workspace_id: workspaceId,
      code: 'master',
      label: 'Master taxonomy',
      kind: 'master',
      catalog_code: null,
      created_at: now
    });
    await addCategories('master', masterCategories, null);

    await tx.categories.createTree({
      workspace_id: workspaceId,
      code: 'web',
      label: 'Web shop',
      kind: 'channel',
      catalog_code: null,
      created_at: now
    });
    if (channel) {
      await tx.locales.updateChannel(workspaceId, channel.code, {
        ...channel,
        category_trees: [...channel.category_trees, { tree_code: 'web', role: 'navigation' }]
      });
    }
    await addCategories('web', webCategories, null);

    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product) {
      const families = new Map(
        (await tx.entities.listFamilies(workspaceId, product.id)).map(family => [
          family.id,
          family.code
        ])
      );
      const roots = (
        await tx.entities.listEntities(workspaceId, {
          entity_type_id: product.id
        })
      )
        .filter(entity => entity.parent_id === null)
        .filter(entity => entity.status === 'active');
      for (const root of roots) {
        const family = families.get(root.family_id) === 'apparel' ? 'apparel' : 'default';
        for (const key of placements[family] ?? []) {
          const categoryId = ids.get(key);
          if (categoryId) await tx.categories.addToCategory(workspaceId, root.id, categoryId, now);
        }
      }
    }
    return { trees: 2, categories };
  });

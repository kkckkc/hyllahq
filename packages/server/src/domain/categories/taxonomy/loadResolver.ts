import type { DatabaseAdapter } from '../../../db/database';
import type { CategoryDb, CategoryTreeDb } from '../db/categoriesDatabase';
import type { ResolverData, SourceCategory } from './resolveCategory';

/** The categories of the trees edited here, as resolution and mappings see them. */
export const loadSources = async (
  db: DatabaseAdapter,
  workspace: string,
  /** The records to read the placements of; all records without. */
  entityIds?: readonly string[]
) => {
  const trees = await db.categories.listTrees(workspace);
  const own = trees.filter(tree => tree.source === null);
  const lists = await Promise.all(
    own.map(tree => db.categories.listCategories(workspace, tree.code))
  );
  const categories = new Map<string, SourceCategory>();
  const rows = new Map<string, CategoryDb>();
  const placements = new Map<string, string[]>();
  for (const [index, tree] of own.entries()) {
    for (const category of lists[index]!) {
      rows.set(category.id, category);
      categories.set(category.id, {
        id: category.id,
        parentId: category.parent_id,
        treeCode: tree.code,
        master: tree.kind === 'master',
        code: category.code
      });
    }
    if (entityIds) continue;
    for (const { entity_id, category_id } of await db.categories.listPlacements(
      workspace,
      tree.code
    )) {
      const list = placements.get(entity_id);
      if (list) list.push(category_id);
      else placements.set(entity_id, [category_id]);
    }
  }
  for (const id of entityIds ?? []) {
    const placed = await db.categories.listForEntity(workspace, id);
    placements.set(
      id,
      placed.filter(category => rows.has(category.id)).map(category => category.id)
    );
  }
  return { trees, categories, rows, placements };
};

/** The categories each category is placed in, for every navigation tree. */
export const loadNavigationMappings = async (db: DatabaseAdapter, workspace: string) => {
  const byTree = new Map<string, Map<string, string[]>>();
  for (const mapping of await db.categories.listNavigationMappings(workspace)) {
    const { category_id, target_tree_code, target_category_id } = mapping;
    const tree = byTree.get(target_tree_code) ?? new Map<string, string[]>();
    tree.set(category_id, [...(tree.get(category_id) ?? []), target_category_id]);
    byTree.set(target_tree_code, tree);
  }
  return byTree;
};

/** What resolving records into one imported taxonomy needs, read once for many records. */
export const loadResolver = async (
  db: DatabaseAdapter,
  workspace: string,
  tree: CategoryTreeDb,
  sources: Awaited<ReturnType<typeof loadSources>>,
  /** The records that are resolved; all records without. */
  entityIds?: readonly string[]
): Promise<ResolverData> => {
  const mappings = (await db.categories.listMappings(workspace)).filter(
    mapping => mapping.target_tree_code === tree.code
  );
  const overrides = new Map<string, string>();
  if (entityIds) {
    for (const id of entityIds) {
      const placed = await db.categories.listForEntity(workspace, id);
      const own = placed.find(category => category.tree_code === tree.code);
      if (own) overrides.set(id, own.id);
    }
  } else {
    for (const { entity_id, category_id } of await db.categories.listPlacements(
      workspace,
      tree.code
    )) {
      overrides.set(entity_id, category_id);
    }
  }
  return {
    categories: sources.categories,
    placements: sources.placements,
    mappings: new Map(mappings.map(m => [m.category_id, m.target_category_id])),
    overrides
  };
};

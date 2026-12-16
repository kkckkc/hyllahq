import type { CategoryRef } from '@hyllahq/api-types/taxonomiesContract';
import type { DatabaseAdapter } from '../../db/database';
import { pathsIn } from './categoryPaths';
import type { CategoryDb } from './db/categoriesDatabase';

/** Describes categories of any tree by id, with their paths, reading every tree once. */
export const loadCategoryRefs = async (db: DatabaseAdapter, workspace: string) => {
  const trees = await db.categories.listTrees(workspace);
  const lists = await Promise.all(
    trees.map(tree => db.categories.listCategories(workspace, tree.code))
  );
  const categories = new Map<string, CategoryDb>(lists.flat().map(c => [c.id, c]));
  const paths = pathsIn([...categories.values()]);
  return {
    categories,
    ref: (id: string): CategoryRef => {
      const category = categories.get(id)!;
      return {
        id,
        tree_code: category.tree_code,
        external_id: category.external_id,
        path: paths.get(id)!,
        retired: category.retired_at !== null
      };
    }
  };
};

/** Describes a few categories, reading only them and the ones above them. */
export const categoryRef = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string
): Promise<CategoryRef> => {
  const category = (await db.categories.getCategory(workspace, id))!;
  const path = [category.label];
  const seen = new Set([id]);
  for (let parent = category.parent_id; parent !== null && !seen.has(parent); ) {
    seen.add(parent);
    const above = (await db.categories.getCategory(workspace, parent))!;
    path.unshift(above.label);
    parent = above.parent_id;
  }
  return {
    id,
    tree_code: category.tree_code,
    external_id: category.external_id,
    path,
    retired: category.retired_at !== null
  };
};

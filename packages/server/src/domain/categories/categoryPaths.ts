import type { DatabaseAdapter } from '../../db/database';
import type { CategoryDb } from './db/categoriesDatabase';

/** The labels from the root down to each category, by category id, among those given. */
export const pathsIn = (categories: CategoryDb[]) => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const paths = new Map<string, string[]>();
  const pathOf = (category: CategoryDb): string[] => {
    const known = paths.get(category.id);
    if (known) return known;
    const parent = category.parent_id === null ? undefined : byId.get(category.parent_id);
    const path = [...(parent ? pathOf(parent) : []), category.label];
    paths.set(category.id, path);
    return path;
  };
  for (const category of categories) pathOf(category);
  return paths;
};

/** The paths of some categories, reading the trees they are in. */
export const categoryPaths = async (
  db: DatabaseAdapter,
  workspace: string,
  categories: CategoryDb[]
) => {
  const trees = [...new Set(categories.map(category => category.tree_code))];
  const all = await Promise.all(trees.map(tree => db.categories.listCategories(workspace, tree)));
  return pathsIn(all.flat());
};

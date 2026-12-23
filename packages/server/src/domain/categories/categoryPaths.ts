import type { DatabaseAdapter } from '../../db/database';
import type { CategoryDb } from './db/categoriesDatabase';

/** The categories from the root down to each category, by category id, among those given. */
const lineagesIn = (categories: CategoryDb[]) => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const lineages = new Map<string, CategoryDb[]>();
  const lineageOf = (category: CategoryDb): CategoryDb[] => {
    const known = lineages.get(category.id);
    if (known) return known;
    const parent = category.parent_id === null ? undefined : byId.get(category.parent_id);
    const lineage = [...(parent ? lineageOf(parent) : []), category];
    lineages.set(category.id, lineage);
    return lineage;
  };
  for (const category of categories) lineageOf(category);
  return lineages;
};

/** The labels from the root down to each category, by category id, among those given. */
export const pathsIn = (categories: CategoryDb[]) =>
  new Map(
    [...lineagesIn(categories)].map(([id, lineage]) => [id, lineage.map(({ label }) => label)])
  );

/**
 * The labels (`path`) and ids (`path_ids`) from the root down to some categories, by category id,
 * reading the trees they are in.
 */
export const categoryPaths = async (
  db: DatabaseAdapter,
  workspace: string,
  categories: CategoryDb[]
) => {
  const trees = [...new Set(categories.map(category => category.tree_code))];
  const all = await Promise.all(trees.map(tree => db.categories.listCategories(workspace, tree)));
  const lineages = lineagesIn(all.flat());
  return new Map(
    categories.map(({ id }) => {
      const lineage = lineages.get(id) ?? [];
      return [
        id,
        { path: lineage.map(({ label }) => label), path_ids: lineage.map(ancestor => ancestor.id) }
      ];
    })
  );
};

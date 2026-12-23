import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';

/** The labels from the root down to the category. */
const categoryLabels = (category: Category, all: Category[]): string[] => {
  const byId = new Map(all.map(item => [item.id, item]));
  const labels: string[] = [];
  const seen = new Set<string>();
  for (
    let current: Category | undefined = category;
    current && !seen.has(current.id);
    current = current.parent_id === null ? undefined : byId.get(current.parent_id)
  ) {
    seen.add(current.id);
    labels.unshift(current.label);
  }
  return labels;
};

/** The labels from the root down to the category, e.g. `Apparel › Shirts`. */
export const categoryPath = (category: Category, all: Category[]): string =>
  categoryLabels(category, all).join(' › ');

const TREE_HUES = [258, 190, 60, 310, 150, 20];

/** A colour that tells the trees apart, by the tree's place in the list of trees. */
export const treeColour = (index: number): string =>
  `oklch(0.7 0.13 ${TREE_HUES[index % TREE_HUES.length]})`;

export type CategoryGroup<C extends Category = Category> = {
  tree: CategoryTree;
  colour: string;
  categories: {
    category: C;
    path: string;
    /** The path above the category itself, with a trailing separator; empty for a root */
    prefix: string;
    leaf: string;
  }[];
};

/**
 * The assigned categories grouped by tree, in tree order. `all` holds every category of the trees,
 * so that paths can be built; a tree without assignments is left out.
 */
export const groupCategories = <C extends Category>(
  assigned: C[],
  trees: CategoryTree[],
  all: Category[]
): CategoryGroup<C>[] =>
  trees
    .map((tree, index) => ({
      tree,
      colour: treeColour(index),
      categories: assigned
        .filter(category => category.tree_code === tree.code)
        .map(category => {
          const labels = categoryLabels(category, all);
          const leaf = labels[labels.length - 1] ?? category.label;
          return {
            category,
            path: labels.join(' › '),
            prefix: labels.length > 1 ? `${labels.slice(0, -1).join(' › ')} › ` : '',
            leaf
          };
        })
        .sort((a, b) => a.path.localeCompare(b.path))
    }))
    .filter(group => group.categories.length > 0);

export type CategoryOption = {
  id: string;
  tree: string;
  path: string;
  colour: string;
  /** The place of the tree in the list of trees */
  order: number;
};

/** Categories not yet assigned, as picker options. */
export const assignableCategories = (
  assigned: Category[],
  trees: CategoryTree[],
  all: Category[]
): CategoryOption[] => {
  const taken = new Set(assigned.map(category => category.id));
  const treeIndex = new Map(trees.map((tree, index) => [tree.code, index]));
  return all
    .filter(category => !taken.has(category.id) && treeIndex.has(category.tree_code))
    .map(category => {
      const index = treeIndex.get(category.tree_code)!;
      return {
        id: category.id,
        tree: trees[index]!.label,
        path: categoryPath(category, all),
        colour: treeColour(index),
        order: index
      };
    })
    .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));
};

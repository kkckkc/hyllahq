type Node = { id: string; parent_id: string | null };

export type TreeRow<T extends Node> = { category: T; depth: number };

/**
 * Orders a flat list depth first, so children follow their parent, keeping the incoming order
 * among siblings. A category whose parent is missing is shown at the root.
 */
export const flattenTree = <T extends Node>(categories: readonly T[]): TreeRow<T>[] => {
  const ids = new Set(categories.map(category => category.id));
  const children = new Map<string | null, T[]>();
  for (const category of categories) {
    const key =
      category.parent_id !== null && ids.has(category.parent_id) ? category.parent_id : null;
    children.set(key, [...(children.get(key) ?? []), category]);
  }
  const rows: TreeRow<T>[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const category of children.get(parentId) ?? []) {
      rows.push({ category, depth });
      visit(category.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
};

/** The ids of a category and everything below it. */
export const subtreeIds = (categories: readonly Node[], id: string): Set<string> => {
  const result = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (
        category.parent_id !== null &&
        result.has(category.parent_id) &&
        !result.has(category.id)
      ) {
        result.add(category.id);
        grew = true;
      }
    }
  }
  return result;
};

/** The records of each category by its id, those of every entity type added up. */
export const countsByCategory = (
  counts: readonly { category_id: string; count: number }[]
): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { category_id, count } of counts) {
    totals.set(category_id, (totals.get(category_id) ?? 0) + count);
  }
  return totals;
};

/** The tree to show: the one asked for, otherwise the master taxonomy, otherwise the first. */
export const pickTree = <T extends { code: string; kind: string }>(
  trees: readonly T[],
  code?: string
): T | null =>
  trees.find(tree => tree.code === code) ??
  trees.find(tree => tree.kind === 'master') ??
  trees[0] ??
  null;

/** The ids of the categories above a category, nearest first. Stops at a missing parent. */
export const ancestorIds = (categories: readonly Node[], id: string): string[] => {
  const parents = new Map(categories.map(category => [category.id, category.parent_id]));
  const result: string[] = [];
  let next = parents.get(id) ?? null;
  while (next !== null && !result.includes(next) && next !== id) {
    result.push(next);
    next = parents.get(next) ?? null;
  }
  return result;
};

type Found = { id: string; path: string[]; path_ids: string[] };

/** A found category, or one above it that shows where it is. */
export type SearchNode = Node & { label: string; match: boolean };

/** The categories a search found as a tree, each below the categories above it. */
export const searchTree = (found: readonly Found[]): TreeRow<SearchNode>[] => {
  const matches = new Set(found.map(category => category.id));
  const nodes = new Map<string, SearchNode>();
  for (const { path, path_ids } of found) {
    for (const [index, id] of path_ids.entries()) {
      nodes.set(id, {
        id,
        parent_id: path_ids[index - 1] ?? null,
        label: path[index] ?? '',
        match: matches.has(id)
      });
    }
  }
  return flattenTree([...nodes.values()]);
};

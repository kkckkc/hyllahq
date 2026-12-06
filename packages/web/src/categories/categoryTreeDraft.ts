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

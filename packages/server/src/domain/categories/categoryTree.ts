type Node = { id: string; parent_id: string | null };

/**
 * Whether moving `id` under `newParentId` would make a category its own ancestor. Moving a
 * category under itself or under any of its descendants is a cycle.
 */
export const wouldCreateCycle = (
  categories: readonly Node[],
  id: string,
  newParentId: string | null
): boolean => {
  if (newParentId === null) return false;
  const parentOf = new Map(categories.map(category => [category.id, category.parent_id]));
  const seen = new Set<string>();
  let current: string | null = newParentId;
  while (current !== null) {
    if (current === id) return true;
    // Defensive: stop on pre-existing corruption instead of looping forever
    if (seen.has(current)) return true;
    seen.add(current);
    current = parentOf.get(current) ?? null;
  }
  return false;
};

/**
 * The categories of one parent, in order, with `moved` placed at a position among the others. A
 * position past the end is the last.
 */
export const placeAmong = <T extends { id: string }>(
  siblings: readonly T[],
  moved: T,
  position: number
): T[] => {
  const others = siblings.filter(sibling => sibling.id !== moved.id);
  return [...others.slice(0, position), moved, ...others.slice(position)];
};

/** The labels from the root of the tree down to each category, by category id. */
export const categoryPaths = (
  categories: readonly (Node & { label: string })[]
): Map<string, string[]> => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const paths = new Map<string, string[]>();
  const pathOf = (id: string, seen: Set<string>): string[] => {
    const known = paths.get(id);
    if (known) return known;
    const category = byId.get(id);
    if (!category) return [];
    // Defensive, as above: a cycle ends the path
    const parent =
      category.parent_id === null || seen.has(category.parent_id)
        ? []
        : pathOf(category.parent_id, seen.add(id));
    const path = [...parent, category.label];
    paths.set(id, path);
    return path;
  };
  for (const category of categories) pathOf(category.id, new Set());
  return paths;
};

/** Categories that are not the parent of another. */
export const leafIds = (categories: readonly Node[]): Set<string> => {
  const parents = new Set(categories.flatMap(category => category.parent_id ?? []));
  return new Set(categories.filter(category => !parents.has(category.id)).map(c => c.id));
};

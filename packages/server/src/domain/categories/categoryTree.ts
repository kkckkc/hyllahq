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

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

/** A place in a tree: a parent, and an index among its children not counting the moved one. */
export type MoveTarget = { parent_id: string | null; position: number };

/** Where on a category another is dropped; `first` and `inside` are its first and last child. */
export type DropZone = 'before' | 'after' | 'first' | 'inside';

const childrenOf = <T extends Node>(categories: readonly T[], parentId: string | null) =>
  categories.filter(category => category.parent_id === parentId);

/** Where a dropped category goes, or null when it cannot go there or is there already. */
export const dropTarget = (
  categories: readonly Node[],
  id: string,
  overId: string,
  zone: DropZone
): MoveTarget | null => {
  const moved = categories.find(category => category.id === id);
  const over = categories.find(category => category.id === overId);
  if (!moved || !over || subtreeIds(categories, id).has(overId)) return null;
  const within = zone === 'first' || zone === 'inside';
  const parent_id = within ? over.id : over.parent_id;
  const siblings = childrenOf(categories, parent_id);
  const others = siblings.filter(sibling => sibling.id !== id);
  const position =
    zone === 'first'
      ? 0
      : zone === 'inside'
        ? others.length
        : others.indexOf(over) + (zone === 'after' ? 1 : 0);
  if (moved.parent_id === parent_id && siblings.indexOf(moved) === position) return null;
  return { parent_id, position };
};

/**
 * Where an arrow key takes a category: up and down among its siblings, right to below the sibling
 * above it and left to after its parent. Null when there is nowhere to go.
 */
export const keyboardTarget = (
  categories: readonly Node[],
  id: string,
  key: string
): MoveTarget | null => {
  const moved = categories.find(category => category.id === id);
  if (!moved) return null;
  const { parent_id } = moved;
  const siblings = childrenOf(categories, parent_id);
  const index = siblings.indexOf(moved);
  const above = siblings[index - 1];
  if (key === 'ArrowUp') return above ? { parent_id, position: index - 1 } : null;
  if (key === 'ArrowDown') {
    return index < siblings.length - 1 ? { parent_id, position: index + 1 } : null;
  }
  if (key === 'ArrowRight') return above ? dropTarget(categories, id, above.id, 'inside') : null;
  if (key === 'ArrowLeft' && parent_id !== null) {
    return dropTarget(categories, id, parent_id, 'after');
  }
  return null;
};

/** The categories after a move, with those of the new parent numbered as the server does. */
export const applyMove = <T extends Node & { sort_order: number }>(
  categories: readonly T[],
  id: string,
  { parent_id, position }: MoveTarget
): T[] => {
  const moved = categories.find(category => category.id === id);
  if (!moved) return [...categories];
  const rest = categories.filter(category => category.id !== id);
  const siblings = childrenOf(rest, parent_id);
  const placed = [...siblings.slice(0, position), { ...moved, parent_id }];
  placed.push(...siblings.slice(position));
  return [
    ...rest.filter(category => category.parent_id !== parent_id),
    ...placed.map((category, sort_order) => ({ ...category, sort_order }))
  ];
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

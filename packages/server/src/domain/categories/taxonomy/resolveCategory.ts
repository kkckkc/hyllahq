/**
 * Which category of an imported taxonomy a record is in: one set on the record, else on a parent
 * variant, else the one mapped from its own categories, then from its parents'.
 */

export type SourceCategory = {
  id: string;
  parentId: string | null;
  treeCode: string;
  master: boolean;
  code: string;
};

export type Resolution = {
  categoryId: string;
  origin: 'record' | 'parent' | 'mapping';
  /** The category whose mapping applies. */
  fromId: string | null;
};

export type ResolverData = {
  /** The categories of the trees edited here, by id. */
  categories: Map<string, SourceCategory>;
  /** The category of the taxonomy each mapped category is mapped to. */
  mappings: Map<string, string>;
  /** The category of the taxonomy set on a record. */
  overrides: Map<string, string>;
  /** The categories of the trees edited here that a record is in. */
  placements: Map<string, string[]>;
};

/** The nearest category at or above one that is mapped, and how deep the start is. */
export const mappedAbove = (
  data: Pick<ResolverData, 'categories'> & { mappings: ReadonlyMap<string, unknown> },
  start: SourceCategory
) => {
  let from: SourceCategory | undefined;
  let depth = 0;
  const seen = new Set<string>();
  for (let at: SourceCategory | undefined = start; at && !seen.has(at.id); ) {
    seen.add(at.id);
    depth++;
    if (!from && data.mappings.has(at.id)) from = at;
    at = at.parentId === null ? undefined : data.categories.get(at.parentId);
  }
  return from && { from, depth };
};

/** `chain` is the record and its parent variants, nearest first. */
export const resolveCategory = (
  data: ResolverData,
  chain: readonly string[]
): Resolution | null => {
  for (const [index, id] of chain.entries()) {
    const override = data.overrides.get(id);
    if (override !== undefined) {
      return { categoryId: override, origin: index === 0 ? 'record' : 'parent', fromId: null };
    }
  }
  for (const id of chain) {
    const [best] = (data.placements.get(id) ?? [])
      .flatMap(categoryId => {
        const category = data.categories.get(categoryId);
        const mapped = category && mappedAbove(data, category);
        return category && mapped ? [{ category, ...mapped }] : [];
      })
      // The master tree first, then by tree, the deepest placement, and the code
      .sort(
        (a, b) =>
          Number(b.category.master) - Number(a.category.master) ||
          a.category.treeCode.localeCompare(b.category.treeCode) ||
          b.depth - a.depth ||
          a.category.code.localeCompare(b.category.code)
      );
    if (best) {
      return {
        categoryId: data.mappings.get(best.from.id)!,
        origin: 'mapping',
        fromId: best.from.id
      };
    }
  }
  return null;
};

export type NavigationData = Pick<ResolverData, 'categories' | 'placements'> & {
  /** The navigation tree, one edited here. */
  treeCode: string;
  /** The categories of the tree each mapped category is placed in. */
  mappings: ReadonlyMap<string, readonly string[]>;
};

/**
 * The categories of a navigation tree a record is in: those it is placed in and those its other
 * categories are mapped to, or else its parent's. `chain` is the record and its parent variants,
 * nearest first.
 */
export const resolveNavigation = (data: NavigationData, chain: readonly string[]): string[] => {
  for (const id of chain) {
    const found = new Set<string>();
    for (const categoryId of data.placements.get(id) ?? []) {
      const category = data.categories.get(categoryId);
      if (!category) continue;
      if (category.treeCode === data.treeCode) {
        found.add(categoryId);
        continue;
      }
      const mapped = mappedAbove(data, category);
      for (const target of mapped ? data.mappings.get(mapped.from.id)! : []) found.add(target);
    }
    if (found.size > 0) return [...found];
  }
  return [];
};

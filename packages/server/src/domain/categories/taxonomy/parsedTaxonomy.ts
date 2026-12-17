/** A category of a taxonomy file, by the channel's own ids. */
export type ParsedCategory = {
  externalId: string;
  parentId: string | null;
  label: string;
};

export type ParsedTaxonomy = {
  /** The version the file states, when it does. */
  version: string | null;
  /** Every parent comes before its children. */
  categories: ParsedCategory[];
  /** Ids the file held more than once; the first was kept. */
  duplicates: number;
};

/** A file that is not the taxonomy it was said to be; the message can be shown to the user. */
export class TaxonomyFileError extends Error {}

const ID = /^\d{1,60}$/;

export const checkId = (id: string) => {
  if (!ID.test(id)) throw new TaxonomyFileError(`'${id.slice(0, 80)}' is not a category id`);
  return id;
};

/** Puts parents first; a category whose parent is missing, or in a loop with it, is a root. */
export const parentsFirst = (categories: ParsedCategory[]) => {
  const byId = new Map(categories.map(category => [category.externalId, category]));
  const ordered: ParsedCategory[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  for (const start of categories) {
    const chain: ParsedCategory[] = [];
    let current: ParsedCategory | undefined = start;
    while (current && !state.has(current.externalId)) {
      state.set(current.externalId, 'visiting');
      chain.push(current);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    for (const category of chain.reverse()) {
      const parent = category.parentId;
      ordered.push(
        parent !== null && state.get(parent) !== 'done' ? { ...category, parentId: null } : category
      );
      state.set(category.externalId, 'done');
    }
  }
  return ordered;
};

import { type Placed, profile, type Profile } from './similarity';

export type IndexedCategory = {
  id: string;
  externalId: string;
  parentId: string | null;
  label: string;
};

/** Paths, siblings and profiles of the categories of one version of a tree. */
export const indexTaxonomy = <T extends IndexedCategory>(categories: T[]) => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const children = new Map<string | null, T[]>();
  for (const category of categories) {
    const list = children.get(category.parentId);
    if (list) list.push(category);
    else children.set(category.parentId, [category]);
  }
  const paths = new Map<string, string[]>();
  const pathOf = (category: T): string[] => {
    let path = paths.get(category.id);
    if (!path) {
      const parent = category.parentId === null ? undefined : byId.get(category.parentId);
      path = [...(parent ? pathOf(parent) : []), category.label];
      paths.set(category.id, path);
    }
    return path;
  };
  const placed = (category: T): Placed => ({
    path: pathOf(category),
    siblings: (children.get(category.parentId) ?? [])
      .filter(sibling => sibling.id !== category.id)
      .map(sibling => sibling.label)
  });
  const profiles = new Map<string, Profile>();
  const profileOf = (category: T) => {
    let found = profiles.get(category.id);
    if (!found) {
      found = profile(placed(category));
      profiles.set(category.id, found);
    }
    return found;
  };
  return { byId, pathOf, profileOf };
};

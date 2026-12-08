/** The variant level typed into the form: blank is the root, otherwise a whole number from 0. */
export const parseSyndicationLevel = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === '') return { level: null, problem: null };
  if (!/^\d+$/.test(trimmed)) {
    return {
      level: null,
      problem: 'The variant level must be a whole number, or blank for the root'
    };
  }
  return { level: Number(trimmed), problem: null };
};

export const describeLevel = (level: number | null) => (level === null ? 'Root' : `Level ${level}`);

export const TREE_ROLE_LABELS = {
  navigation: 'Navigation',
  classification: 'Classification'
} as const;

/** The trees a channel in the catalog can use: its own and those of the whole workspace. */
export const eligibleTrees = <T extends { catalog_code: string | null }>(
  trees: readonly T[],
  catalogCode: string | null
) => trees.filter(tree => tree.catalog_code === null || tree.catalog_code === catalogCode);

/** The first tree and role that no link uses yet, or null when there is none. */
export const nextTreeLink = (
  links: readonly { tree_code: string; role: string }[],
  treeCodes: readonly string[]
) => {
  for (const tree_code of treeCodes) {
    for (const role of ['navigation', 'classification'] as const) {
      if (!links.some(link => link.tree_code === tree_code && link.role === role)) {
        return { tree_code, role };
      }
    }
  }
  return null;
};

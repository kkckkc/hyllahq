import { t } from '../i18n/i18n';
/** The variant level typed into the form: blank is the root, otherwise a whole number from 0. */
export const parseSyndicationLevel = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === '') return { level: null, problem: null };
  if (!/^\d+$/.test(trimmed)) {
    return {
      level: null,
      problem: t('channels.variantLevelRule')
    };
  }
  return { level: Number(trimmed), problem: null };
};

export const describeLevel = (level: number | null) =>
  level === null ? t('channels.levelRoot') : t('channels.level', { level });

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

/** Currency codes typed into the form, separated by commas or spaces. Blank means any currency. */
export const parseCurrencies = (text: string) => {
  const codes = text
    .split(/[\s,]+/)
    .map(code => code.trim().toUpperCase())
    .filter(code => code !== '');
  const bad = codes.find(code => !/^[A-Z]{3}$/.test(code));
  if (bad !== undefined) {
    return { codes: [], problem: t('channels.notACurrency', { code: bad }) };
  }
  return { codes: [...new Set(codes)].sort(), problem: null };
};

export type MappingDraft = { attribute_id: string; target_field: string };

/** The mappings to save: rows without an attribute or a field name are dropped, names trimmed. */
export const cleanMappings = (rows: readonly MappingDraft[]) =>
  rows
    .map(row => ({ attribute_id: row.attribute_id, target_field: row.target_field.trim() }))
    .filter(row => row.attribute_id !== '' && row.target_field !== '');

/** Explains why the mappings cannot be saved, or null. An attribute and a field name are used once. */
export const mappingProblem = (rows: readonly MappingDraft[]) => {
  const mappings = cleanMappings(rows);
  const attributes = new Set<string>();
  const fields = new Set<string>();
  for (const { attribute_id, target_field } of mappings) {
    if (attributes.has(attribute_id)) return t('channels.mappedOnce');
    if (fields.has(target_field)) return t('channels.fieldNameTwice', { field: target_field });
    attributes.add(attribute_id);
    fields.add(target_field);
  }
  return null;
};

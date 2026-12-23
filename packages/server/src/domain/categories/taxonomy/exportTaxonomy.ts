import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import type { DatabaseAdapter } from '../../../db/database';
import type { ChannelDb } from '../../locales/db/localesDatabase';
import { pathsIn } from '../categoryPaths';
import type { CategoryTreeDb } from '../db/categoriesDatabase';
import { loadNavigationMappings, loadResolver, loadSources } from './loadResolver';
import { resolveCategory, resolveNavigation } from './resolveCategory';

export type ExportedCategory = {
  tree_code: string;
  source: TaxonomySource;
  external_id: string;
  path: string[];
  /** The release of an ETIM or GPC tree. */
  version?: string;
};

export type NavigationCategory = { tree_code: string; code: string; path: string[] };

export type ExportedCategories = {
  /** The category in the imported taxonomy the channel classifies by. */
  category?: ExportedCategory;
  /** The places in the navigation trees of the channel. */
  navigation_categories?: NavigationCategory[];
  /** Set when the channel requires a category and the record has none, so that it is held back. */
  missing_category?: true;
};

/** The trees a channel finds the categories of its records in. */
export const channelTrees = (
  channel: Pick<ChannelDb, 'category_trees'>,
  trees: readonly CategoryTreeDb[]
) => {
  const linked = (role: 'navigation' | 'classification') => {
    const codes = new Set(
      channel.category_trees.filter(link => link.role === role).map(link => link.tree_code)
    );
    return trees
      .filter(tree => codes.has(tree.code))
      .toSorted((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  };
  return {
    /** The imported taxonomy it classifies by; null when it classifies by none. */
    classification: linked('classification').find(tree => tree.source !== null) ?? null,
    /** The trees edited here that people browse. */
    navigation: linked('navigation').filter(tree => tree.source === null)
  };
};

type Options = {
  /** The records that are resolved, with their parents; all records without. */
  entityIds?: readonly string[];
  /** The categories and placements, when they are read already. */
  sources?: Awaited<ReturnType<typeof loadSources>>;
  /** The parents that are known already, by record. */
  parents?: ReadonlyMap<string, string | null>;
};

/** How to find the categories a channel exports each record with. */
export const exportTaxonomy = (db: DatabaseAdapter, channel: ChannelDb, options: Options = {}) => {
  let loaded: ReturnType<typeof loadExportTaxonomy> | undefined;
  return async (entityId: string): Promise<ExportedCategories> => {
    loaded ??= loadExportTaxonomy(db, channel, options);
    return (await loaded)(entityId);
  };
};

const loadExportTaxonomy = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  { entityIds, sources: known, parents: knownParents }: Options
) => {
  const workspace = channel.workspace_id;
  const required = channel.requires_category === true;
  const { classification, navigation } = channelTrees(
    channel,
    known?.trees ?? (await db.categories.listTrees(workspace))
  );
  if (classification === null && navigation.length === 0) {
    return async (): Promise<ExportedCategories> => (required ? { missing_category: true } : {});
  }
  const sources = known ?? (await loadSources(db, workspace, entityIds));
  const parents = new Map(knownParents);
  const parentOf = async (id: string) => {
    let parent = parents.get(id);
    if (parent === undefined) {
      parent = (await db.entities.getEntity(workspace, id))?.parent_id ?? null;
      parents.set(id, parent);
    }
    return parent;
  };
  const classify =
    classification === null
      ? null
      : await loadClassification(db, workspace, classification, sources, entityIds);
  const navigate =
    navigation.length === 0 ? null : await loadNavigation(db, workspace, navigation, sources);

  return async (entityId: string): Promise<ExportedCategories> => {
    const chain = [entityId];
    for (let next = await parentOf(entityId); next !== null; next = await parentOf(next)) {
      if (chain.includes(next)) break;
      chain.push(next);
    }
    const category = classify?.(chain);
    const places = navigate?.(chain) ?? [];
    const missing = classify === null ? places.length === 0 : category === undefined;
    return {
      ...(category ? { category } : {}),
      ...(places.length > 0 ? { navigation_categories: places } : {}),
      ...(required && missing ? { missing_category: true } : {})
    };
  };
};

const loadClassification = async (
  db: DatabaseAdapter,
  workspace: string,
  tree: CategoryTreeDb,
  sources: Awaited<ReturnType<typeof loadSources>>,
  entityIds: readonly string[] | undefined
) => {
  const { code, source } = tree;
  const data = await loadResolver(db, workspace, tree, sources, entityIds);
  const categories = await db.categories.listCategories(workspace, code);
  const byId = new Map(categories.map(category => [category.id, category]));
  const paths = pathsIn(categories);

  return (chain: readonly string[]): ExportedCategory | undefined => {
    const resolved = resolveCategory(data, chain);
    const category = resolved && byId.get(resolved.categoryId);
    if (!category) return undefined;
    return {
      tree_code: code,
      source: source!,
      external_id: category.external_id!,
      path: paths.get(category.id)!,
      ...((source === 'etim' || source === 'gpc') && tree.source_version
        ? { version: tree.source_version }
        : {})
    };
  };
};

const loadNavigation = async (
  db: DatabaseAdapter,
  workspace: string,
  trees: readonly CategoryTreeDb[],
  { categories, placements, rows }: Awaited<ReturnType<typeof loadSources>>
) => {
  const mappings = await loadNavigationMappings(db, workspace);
  const paths = pathsIn([...rows.values()]);
  const data = trees.map(({ code }) => ({
    categories,
    placements,
    treeCode: code,
    mappings: mappings.get(code) ?? new Map<string, string[]>()
  }));
  return (chain: readonly string[]): NavigationCategory[] =>
    data.flatMap(tree =>
      resolveNavigation(tree, chain)
        .map(id => ({ tree_code: tree.treeCode, code: rows.get(id)!.code, path: paths.get(id)! }))
        // In a fixed order, as a release is compared with the one before it
        .sort((a, b) => (a.code < b.code ? -1 : 1))
    );
};

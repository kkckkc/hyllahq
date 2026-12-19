import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import type { DatabaseAdapter } from '../../../db/database';
import type { ChannelDb } from '../../locales/db/localesDatabase';
import { pathsIn } from '../categoryPaths';
import { loadResolver, loadSources } from './loadResolver';
import { resolveCategory } from './resolveCategory';

export type ExportedCategory = {
  tree_code: string;
  source: TaxonomySource;
  external_id: string;
  path: string[];
  /** The release of an ETIM or GPC tree. */
  version?: string;
};

/**
 * How to find the category of each record a channel exports, in the imported taxonomy it
 * classifies by; null when it classifies by none.
 */
export const exportTaxonomy = (db: DatabaseAdapter, channel: ChannelDb) => {
  let loaded: ReturnType<typeof loadExportTaxonomy> | undefined;
  return async (entityId: string) => {
    loaded ??= loadExportTaxonomy(db, channel);
    return (await loaded)?.(entityId);
  };
};

const loadExportTaxonomy = async (db: DatabaseAdapter, channel: ChannelDb) => {
  const workspace = channel.workspace_id;
  const linked = channel.category_trees
    .filter(link => link.role === 'classification')
    .map(link => link.tree_code)
    .toSorted();
  let tree = null;
  for (const code of linked) {
    const candidate = await db.categories.getTree(workspace, code);
    if (candidate?.source) {
      tree = candidate;
      break;
    }
  }
  if (tree === null) return null;
  const { code, source } = tree;
  const data = await loadResolver(db, workspace, tree, await loadSources(db, workspace));
  const categories = await db.categories.listCategories(workspace, code);
  const byId = new Map(categories.map(category => [category.id, category]));
  const paths = pathsIn(categories);
  const parents = new Map<string, string | null>();
  const parentOf = async (id: string) => {
    let parent = parents.get(id);
    if (parent === undefined) {
      parent = (await db.entities.getEntity(workspace, id))?.parent_id ?? null;
      parents.set(id, parent);
    }
    return parent;
  };

  return async (entityId: string): Promise<ExportedCategory | undefined> => {
    const chain = [entityId];
    for (let next = await parentOf(entityId); next !== null; next = await parentOf(next)) {
      if (chain.includes(next)) break;
      chain.push(next);
    }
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

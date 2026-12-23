import type { TaxonomyAffected, TaxonomyChange } from '@hyllahq/api-types/taxonomiesContract';
import type { DatabaseAdapter } from '../../../db/database';
import { loadCategoryRefs } from '../categoryRefs';
import type { CategoryDb, TaxonomyChangeDb, TaxonomyUpdateDb } from '../db/categoriesDatabase';
import { loadResolver, loadSources } from './loadResolver';
import { resolveCategory } from './resolveCategory';
import { suggester } from './suggestReplacements';
import type { IndexedCategory } from './taxonomyIndex';

/** What the user chose to keep, as stored. */
export const keptKey = (categoryId: string, sourceId: string | null) =>
  `${categoryId}:${sourceId ?? ''}`;

export const asIndexed = (category: CategoryDb): IndexedCategory => ({
  id: category.id,
  externalId: category.external_id!,
  parentId: category.parent_id,
  label: category.label
});

/** The changes of an update: as its change list tells, where it has one. */
export const changesOf = (update: TaxonomyUpdateDb): TaxonomyChangeDb[] =>
  update.change_list?.changes ?? update.changes;

const LEAVES_DECISIONS = new Set<TaxonomyChange['kind']>([
  'split',
  'merged',
  'replaced',
  'removed'
]);

type Affected = TaxonomyAffected & { changeId: string };

/**
 * What a new version of a taxonomy still leaves to decide: the mappings and records pointing to a
 * category it removed, or to one it split or a change list says to leave and that the user has not
 * chosen to keep. Read from what points there now, so a decided item is gone.
 */
export const openDecisions = async (
  db: DatabaseAdapter,
  workspace: string,
  update: TaxonomyUpdateDb,
  only?: { changeId: string; categoryId: string },
  /** Off where only the number of decisions matters, as ranking a large taxonomy takes time */
  withSuggestions = true
) => {
  const tree = (await db.categories.getTree(workspace, update.tree_code))!;
  const { categories, ref } = await loadCategoryRefs(db, workspace);
  const sources = await loadSources(db, workspace);
  const data = await loadResolver(db, workspace, tree, sources);
  const kept = new Set(update.kept);

  // Records counted by the category their mapping comes from, those with an own choice apart
  const through = new Map<string, number>();
  for (const entity of sources.placements.keys()) {
    const resolved = resolveCategory(data, [entity]);
    if (resolved?.fromId) through.set(resolved.fromId, (through.get(resolved.fromId) ?? 0) + 1);
  }
  const chosen = new Map<string, number>();
  for (const id of data.overrides.values()) chosen.set(id, (chosen.get(id) ?? 0) + 1);

  const inTree = [...categories.values()].filter(c => c.tree_code === tree.code);
  const suggest = withSuggestions
    ? suggester(inTree.map(asIndexed), inTree.filter(c => c.retired_at === null).map(asIndexed))
    : () => [];

  const changes = only
    ? changesOf(update).filter(change => change.id === only.changeId)
    : changesOf(update);
  const items: (TaxonomyChange & { affected: TaxonomyAffected[] })[] = changes.map(change => {
    const affected: Affected[] = [];
    const exact = change.exact ?? false;
    const after = change.after.map(item => item.id);
    if (LEAVES_DECISIONS.has(change.kind)) {
      for (const { id } of change.before) {
        if (only && id !== only.categoryId) continue;
        const category = categories.get(id);
        if (!category) continue;
        const mapped = [...data.mappings]
          .filter(([, target]) => target === id)
          .map(([source]) => source);
        const pointing: (string | null)[] = [...mapped, ...(chosen.has(id) ? [null] : [])];
        const open = pointing.filter(
          source =>
            category.retired_at !== null ||
            ((change.kind === 'split' || (exact && !after.includes(id))) &&
              !kept.has(keptKey(id, source)))
        );
        if (open.length === 0) continue;
        const suggestions = suggest(id, after, exact && after.length > 0).map(suggestion => ({
          category: ref(suggestion.id),
          score: suggestion.score
        }));
        const stays = category.retired_at === null && after.includes(id);
        const target = stays ? null : suggestions[0]?.category.id;
        const preselected = exact && target !== undefined ? { target_id: target } : null;
        for (const source of open) {
          affected.push({
            changeId: change.id,
            category: ref(id),
            source: source === null ? null : ref(source),
            products: source === null ? chosen.get(id)! : (through.get(source) ?? 0),
            suggestions,
            preselected
          });
        }
      }
    }
    return { ...change, exact, affected: affected.map(({ changeId: _, ...item }) => item) };
  });
  const open = items.reduce((sum, item) => sum + item.affected.length, 0);
  return { items, open, tree, inTree, ref };
};

import type { TaxonomyChangeKind, TaxonomyRef } from '@hyllahq/api-types/taxonomiesContract';
import type { TaxonomyChangeDb } from '../db/categoriesDatabase';
import { similarity, words } from './similarity';
import { type IndexedCategory, indexTaxonomy } from './taxonomyIndex';

/** How alike a removed category and another must be to say it was merged into it. */
const MERGE_SCORE = 0.35;

export const changeOf = (
  kind: TaxonomyChangeKind,
  before: TaxonomyRef[],
  after: TaxonomyRef[]
): TaxonomyChangeDb => {
  const key = (before.length > 0 ? before : after).map(ref => ref.external_id).join('-');
  return { id: `${kind}-${key}`, kind, before, after };
};

/**
 * What differs between two versions of a taxonomy. A category keeps its id across versions, so
 * removed, added, renamed and moved are exact. The files do not say what was split or merged, so
 * those are inferred: two or more new categories at or beside one that share its name mean it was
 * likely split, and two or more removed categories closest to the same one were likely merged.
 */
export const diffTaxonomy = (
  before: IndexedCategory[],
  after: IndexedCategory[]
): TaxonomyChangeDb[] => {
  const old = indexTaxonomy(before);
  const next = indexTaxonomy(after);
  const oldRef = (category: IndexedCategory): TaxonomyRef => ({
    id: category.id,
    external_id: category.externalId,
    path: old.pathOf(category)
  });
  const newRef = (category: IndexedCategory): TaxonomyRef => ({
    id: category.id,
    external_id: category.externalId,
    path: next.pathOf(category)
  });
  const changes: TaxonomyChangeDb[] = [];
  const change = (kind: TaxonomyChangeKind, from: IndexedCategory[], to: IndexedCategory[]) => {
    changes.push(changeOf(kind, from.map(oldRef), to.map(newRef)));
  };

  const added = after.filter(category => !old.byId.has(category.id));
  const addedUnder = new Map<string | null, IndexedCategory[]>();
  for (const category of added) {
    addedUnder.set(category.parentId, [...(addedUnder.get(category.parentId) ?? []), category]);
  }
  const removed = before.filter(category => !next.byId.has(category.id));
  const removedUnder = new Map<string | null, number>();
  for (const category of removed) {
    removedUnder.set(category.parentId, (removedUnder.get(category.parentId) ?? 0) + 1);
  }

  const explained = new Set<string>();
  const split = new Set<string>();
  for (const source of before) {
    const gone = !next.byId.has(source.id);
    const beneath = addedUnder.get(source.id) ?? [];
    const beside = addedUnder.get(source.parentId) ?? [];
    if (beneath.length + beside.length < 2) continue;
    const name = words(source.label);
    const shares = (category: IndexedCategory) =>
      !explained.has(category.id) && [...words(category.label)].some(word => name.has(word));
    let targets = [...beneath, ...beside].filter(shares);
    // The only category removed under its parent: the new ones beside it took its place
    if (targets.length < 2 && gone && removedUnder.get(source.parentId) === 1) {
      targets = beside.filter(category => !explained.has(category.id));
    }
    if (targets.length < 2) continue;
    for (const target of targets) explained.add(target.id);
    split.add(source.id);
    change('split', [source], gone ? targets : [next.byId.get(source.id)!, ...targets]);
  }

  // Without a shared word of the name, two categories are not alike enough to have been merged
  const byWord = new Map<string, IndexedCategory[]>();
  for (const category of after) {
    for (const word of words(category.label)) {
      const list = byWord.get(word);
      if (list) list.push(category);
      else byWord.set(word, [category]);
    }
  }
  const mergedInto = new Map<string, IndexedCategory[]>();
  const orphans = removed.filter(category => !split.has(category.id));
  for (const category of orphans) {
    const profile = old.profileOf(category);
    let best: IndexedCategory | undefined;
    let score = MERGE_SCORE;
    const candidates = new Set([...words(category.label)].flatMap(word => byWord.get(word) ?? []));
    for (const candidate of candidates) {
      const value = similarity(profile, next.profileOf(candidate));
      if (value >= score) {
        best = candidate;
        score = value;
      }
    }
    if (best) mergedInto.set(best.id, [...(mergedInto.get(best.id) ?? []), category]);
  }
  const merged = new Set<string>();
  for (const [target, sources] of mergedInto) {
    if (sources.length < 2) continue;
    for (const source of sources) merged.add(source.id);
    explained.add(target);
    change('merged', sources, [next.byId.get(target)!]);
  }
  for (const category of orphans) {
    if (!merged.has(category.id)) change('removed', [category], []);
  }

  for (const category of after) {
    const previous = old.byId.get(category.id);
    if (!previous) {
      if (!explained.has(category.id)) change('added', [], [category]);
      continue;
    }
    if (previous.label !== category.label) change('renamed', [previous], [category]);
    if (previous.parentId !== category.parentId) change('moved', [previous], [category]);
  }
  return changes;
};

import { similarity } from './similarity';
import { type IndexedCategory, indexTaxonomy } from './taxonomyIndex';

/** Below this a category has nothing to do with the one it would replace. */
const MIN_SCORE = 0.2;
/** How much more a category that the change itself points to counts. */
const NAMED_BONUS = 0.3;
const LIMIT = 3;
export const AI_CANDIDATE_LIMIT = 150;

/**
 * The categories that could replace ones a new version changed: the most alike in name and place,
 * those the change points to first.
 */
const ranker = <T extends IndexedCategory>(all: T[], current: T[]) => {
  const index = indexTaxonomy(all);
  return (categoryId: string, named: readonly string[], minScore = 0) => {
    const source = index.byId.get(categoryId);
    if (!source) return [];
    const profile = index.profileOf(source);
    const namedIds = new Set(named);
    return current
      .filter(candidate => candidate.id !== categoryId)
      .map(candidate => {
        const score = similarity(profile, index.profileOf(candidate));
        return {
          id: candidate.id,
          score: namedIds.has(candidate.id) ? Math.min(1, score + NAMED_BONUS) : score
        };
      })
      .filter(suggestion => suggestion.score >= minScore)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  };
};

export const suggester = <T extends IndexedCategory>(all: T[], current: T[]) => {
  const rank = ranker(all, current);
  /** With `onlyNamed`, all of the named categories and no others, however little alike. */
  return (categoryId: string, named: readonly string[], onlyNamed = false) =>
    (onlyNamed
      ? rank(categoryId, named).filter(({ id }) => named.includes(id))
      : rank(categoryId, named, MIN_SCORE).slice(0, LIMIT)
    ).map(({ id, score }) => ({ id, score: Math.round(score * 100) / 100 }));
};

/** Include candidates with different names, with room for related branches and newly added nodes. */
export const replacementCandidates = (
  all: IndexedCategory[],
  current: IndexedCategory[],
  categoryId: string,
  named: readonly string[],
  introduced: ReadonlySet<string>,
  oldPath: string[]
) => {
  const ranked = ranker(all, current)(categoryId, named);
  const index = indexTaxonomy(all);
  const candidates = ranked.map(({ id, score }) => ({
    id,
    score: Math.round(score * 100) / 100,
    path: index.pathOf(index.byId.get(id)!)
  }));
  if (candidates.length <= AI_CANDIDATE_LIMIT) return candidates;

  const branchDepth = (path: string[]) => {
    let depth = 0;
    while (depth < oldPath.length - 1 && depth < path.length && oldPath[depth] === path[depth]) {
      depth++;
    }
    return depth;
  };
  const related = candidates
    .map(candidate => ({ candidate, depth: branchDepth(candidate.path) }))
    .filter(({ depth }) => depth > 0)
    .sort((a, b) => b.depth - a.depth)
    .map(({ candidate }) => candidate);
  const selected = new Map<string, (typeof candidates)[number]>();
  const add = (items: typeof candidates, limit: number) => {
    for (const candidate of items) {
      if (limit === 0 || selected.size === AI_CANDIDATE_LIMIT) break;
      if (selected.has(candidate.id)) continue;
      selected.set(candidate.id, candidate);
      limit--;
    }
  };
  add(candidates, LIMIT);
  const namedIds = new Set(named);
  add(
    candidates.filter(candidate => namedIds.has(candidate.id)),
    47
  );
  add(related, 50);
  add(
    candidates.filter(candidate => introduced.has(candidate.id)),
    25
  );
  add(candidates, AI_CANDIDATE_LIMIT);
  return [...selected.values()];
};

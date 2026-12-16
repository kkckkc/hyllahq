import { similarity } from './similarity';
import { type IndexedCategory, indexTaxonomy } from './taxonomyIndex';

/** Below this a category has nothing to do with the one it would replace. */
const MIN_SCORE = 0.2;
/** How much more a category that the change itself points to counts. */
const NAMED_BONUS = 0.3;
const LIMIT = 3;

/**
 * The categories that could replace ones a new version changed: the most alike in name and place,
 * those the change points to first.
 */
export const suggester = <T extends IndexedCategory>(all: T[], current: T[]) => {
  const index = indexTaxonomy(all);
  return (categoryId: string, named: readonly string[]) => {
    const source = index.byId.get(categoryId);
    if (!source) return [];
    const profile = index.profileOf(source);
    return current
      .filter(candidate => candidate.id !== categoryId)
      .map(candidate => {
        const score = similarity(profile, index.profileOf(candidate));
        return {
          id: candidate.id,
          score: named.includes(candidate.id) ? Math.min(1, score + NAMED_BONUS) : score
        };
      })
      .filter(suggestion => suggestion.score >= MIN_SCORE)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, LIMIT)
      .map(({ id, score }) => ({ id, score: Math.round(score * 100) / 100 }));
  };
};

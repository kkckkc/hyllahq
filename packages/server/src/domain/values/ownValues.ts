import { rankFor, type ResolvableCandidate } from './resolveValue';
import { scopeKey } from './valueScope';

/**
 * The value that wins at each address the entities set themselves: per entity, attribute,
 * locale, catalog and channel, the active candidate ranked first by the attribute's ownership policy, as
 * `resolveValue` ranks them, with ties going to the source name. Nothing is inherited or fallen
 * back to, so these are the values a client sets to put the same record back. Sorted by
 * entity, attribute, locale, catalog and channel.
 */
export const ownValues = <C extends ResolvableCandidate & { attribute_id: string }>(
  candidates: readonly C[],
  sourcesOf: (attributeId: string) => readonly string[]
): C[] => {
  const ranks = new Map<string, ReturnType<typeof rankFor>>();
  const rankOf = (candidate: C) => {
    let rank = ranks.get(candidate.attribute_id);
    if (rank === undefined) {
      rank = rankFor(sourcesOf(candidate.attribute_id));
      ranks.set(candidate.attribute_id, rank);
    }
    return rank(candidate.source);
  };
  const best = new Map<string, { candidate: C; order: number }>();
  for (const candidate of candidates) {
    if (candidate.state !== 'active') continue;
    const order = rankOf(candidate);
    if (order === null) continue;
    const key = [
      candidate.entity_id,
      candidate.attribute_id,
      scopeKey(candidate)
    ].join('\u0000');
    const current = best.get(key);
    if (
      current === undefined ||
      order < current.order ||
      (order === current.order && candidate.source.localeCompare(current.candidate.source) < 0)
    ) {
      best.set(key, { candidate, order });
    }
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...best.values()]
    .map(({ candidate }) => candidate)
    .toSorted(
      (a, b) =>
        compare(a.entity_id, b.entity_id) ||
        compare(a.attribute_id, b.attribute_id) ||
        compare(a.locale, b.locale) ||
        compare(a.catalog, b.catalog) ||
        compare(a.channel, b.channel)
    );
};

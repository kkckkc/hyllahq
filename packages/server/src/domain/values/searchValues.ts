import { resolveValue } from './resolveValue';
import type { SearchValueDb, ValueCandidateDb } from './db/valuesDatabase';

/** Longer texts are searched but not matched exactly by filters and facets. */
const MAX_KEY_LENGTH = 256;

/** What the search index holds for one winning value; a list has one row per entry. */
const rowsOf = ({ attribute_id, locale, channel, value, number }: ValueCandidateDb) => {
  const address = { attribute_id, locale, channel };
  const row = (key: string | null, text: string | null = null): SearchValueDb => ({
    ...address,
    value_key: key !== null && key.length <= MAX_KEY_LENGTH ? key : null,
    text,
    number
  });
  if (typeof value === 'string') return [row(value, value)];
  if (typeof value === 'boolean') return [row(String(value))];
  if (Array.isArray(value)) {
    return value.filter(item => typeof item === 'string').map(item => row(item));
  }
  // Numbers and measurements; prices and tables are not searched
  return number === null ? [] : [row(null)];
};

/**
 * The search index rows of one entity: at each address it sets itself, the value that wins there.
 * Nothing inherited or fallen back to is included, so a row never shows a value of another locale.
 */
export const searchValuesOf = (
  entityId: string,
  candidates: readonly ValueCandidateDb[],
  sourcesOf: (attributeId: string) => { sources?: readonly string[] }
) => {
  const addresses = new Map<string, ValueCandidateDb[]>();
  for (const candidate of candidates) {
    if (candidate.entity_id !== entityId) continue;
    const key = `${candidate.attribute_id}\u0000${candidate.locale}\u0000${candidate.channel}`;
    addresses.set(key, [...(addresses.get(key) ?? []), candidate]);
  }
  return [...addresses.values()].flatMap(here => {
    const { attribute_id, locale, channel } = here[0]!;
    const result = resolveValue({
      chain: [entityId],
      candidates: here,
      locale,
      channel,
      fallbacks: [],
      ...sourcesOf(attribute_id)
    });
    const winner = result?.explanation.find(entry => entry.outcome === 'won')?.candidate;
    return winner ? rowsOf(winner) : [];
  });
};

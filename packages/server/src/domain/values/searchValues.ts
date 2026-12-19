import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { defaultSearchEntries } from '@hyllahq/api-types/attributeTypes/values';
import { resolveValue } from './resolveValue';
import type { SearchValueDb, ValueCandidateDb } from './db/valuesDatabase';
import { scopeKey } from './valueScope';

/** Longer texts are searched but not matched exactly by filters and facets. */
const MAX_KEY_LENGTH = 256;

/** What the search index holds for one winning value; a list has one row per entry. */
const rowsOf = (
  { attribute_id, locale, catalog, channel, value, number }: ValueCandidateDb,
  type: string | undefined
) => {
  const custom = type === undefined ? undefined : findAttributeType(type)?.searchEntries;
  return (custom ?? defaultSearchEntries)(value, number).map(
    ({ key, text }): SearchValueDb => ({
      attribute_id,
      locale,
      catalog,
      channel,
      value_key: key !== null && key.length <= MAX_KEY_LENGTH ? key : null,
      text,
      number
    })
  );
};

/**
 * The search index rows of one entity: at each address it sets itself, the value that wins there.
 * Nothing inherited or fallen back to is included, so a row never shows a value of another locale.
 */
export const searchValuesOf = (
  entityId: string,
  candidates: readonly ValueCandidateDb[],
  attributeOf: (attributeId: string) => { sources?: readonly string[]; type?: string }
) => {
  const addresses = new Map<string, ValueCandidateDb[]>();
  for (const candidate of candidates) {
    if (candidate.entity_id !== entityId) continue;
    const key = `${candidate.attribute_id}|${scopeKey(candidate)}`;
    addresses.set(key, [...(addresses.get(key) ?? []), candidate]);
  }
  return [...addresses.values()].flatMap(here => {
    const { attribute_id, locale, catalog, channel } = here[0]!;
    const { sources, type } = attributeOf(attribute_id);
    const result = resolveValue({
      chain: [entityId],
      candidates: here,
      locale,
      catalog,
      channel,
      fallbacks: [],
      ...(sources ? { sources } : {})
    });
    const winner = result?.explanation.find(entry => entry.outcome === 'won')?.candidate;
    return winner ? rowsOf(winner, type) : [];
  });
};

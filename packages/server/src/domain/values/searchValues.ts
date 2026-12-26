import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { defaultSearchEntries } from '@hyllahq/api-types/attributeTypes/values';
import { isEmptyValue } from '@hyllahq/api-types/recordFilter';
import { resolveValue } from './resolveValue';
import type { SearchValueDb, ValueCandidateDb } from './db/valuesDatabase';
import { scopeKey } from './valueScope';

/** Longer texts are searched but not matched exactly by filters and facets. */
export const MAX_KEY_LENGTH = 256;

/** The key of a value that is empty: it is found as such, and hides what it would inherit. */
const EMPTY_KEY = '';

/**
 * What the search index holds for one winning value; a list has one row per entry. A value that is
 * empty, or that has nothing to be found by, still has a row, which tells whether there is a value.
 */
const rowsOf = (
  { attribute_id, locale, catalog, channel, value, number }: ValueCandidateDb,
  type: string | undefined
): SearchValueDb[] => {
  const at = { attribute_id, locale, catalog, channel };
  if (isEmptyValue(value)) return [{ ...at, value_key: EMPTY_KEY, text: null, number: null }];
  const custom = type === undefined ? undefined : findAttributeType(type)?.searchEntries;
  const entries = (custom ?? defaultSearchEntries)(value, number);
  return (entries.length > 0 ? entries : [{ key: null, text: null }]).map(
    ({ key, text }): SearchValueDb => ({
      ...at,
      value_key: key !== null && key !== EMPTY_KEY && key.length <= MAX_KEY_LENGTH ? key : null,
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

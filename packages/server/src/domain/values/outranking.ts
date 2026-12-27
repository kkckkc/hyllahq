import { isDeepStrictEqual } from 'node:util';
import { sourceRank } from '@hyllahq/api-types/attributeOwnership';
import type { ValueCandidateDb } from './db/valuesDatabase';
import type { ValueAddress } from './valueService';
import { sameScope, scopeOfAddress } from './valueScope';

/**
 * The active values of other sources on the record at the same address that would be shown instead
 * of `value` from the source of the address. Those that are equal to it are not in its way.
 */
export const outrankingOf = (
  candidates: readonly ValueCandidateDb[],
  sources: readonly string[],
  address: ValueAddress,
  value: unknown
) => {
  const { source } = address;
  const rank = sourceRank(sources, source);
  if (rank === null) return [];
  const scope = scopeOfAddress(address);
  return candidates.filter(candidate => {
    const other = sourceRank(sources, candidate.source);
    return (
      candidate.entity_id === address.entityId &&
      candidate.attribute_id === address.attributeId &&
      sameScope(candidate, scope) &&
      candidate.source !== source &&
      candidate.state === 'active' &&
      other !== null &&
      // Sources of equal rank are ordered by name, as when resolving
      (other < rank || (other === rank && candidate.source.localeCompare(source) < 0)) &&
      !isDeepStrictEqual(candidate.value, value)
    );
  });
};

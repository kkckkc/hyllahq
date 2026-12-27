import { isRequestedSource } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { policyOf } from '../attributes/attributePolicy';
import {
  requireWritable,
  setValueState,
  type ValueAddress,
  type WriteContext
} from './valueService';
import { outrankingOf } from './outranking';

/**
 * Makes way for a value a person asked for, such as an accepted AI suggestion or a requested
 * translation, so that it is the one shown once written: a different value of a higher-ranked
 * source at the same address is set aside when that source too writes for a person (by hand, AI
 * or translation). A rule or an import with precedence stands, and `blocked` is thrown.
 */
export const setAsideOutranking = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  value: unknown,
  blocked: (source: string) => Error
) => {
  const attribute = await requireWritable(tx, context.workspaceId, address);
  const { sources } = await policyOf(tx, context.workspaceId, attribute);
  const inTheWay = outrankingOf(
    await tx.values.listCandidates(context.workspaceId, [address.entityId]),
    sources,
    address,
    value
  );
  // Refuse before changing anything
  const standing = inTheWay.find(candidate => !isRequestedSource(candidate.source));
  if (standing !== undefined) throw blocked(standing.source);
  for (const candidate of inTheWay) {
    await setValueState(tx, context, { ...address, source: candidate.source }, 'rejected');
  }
};

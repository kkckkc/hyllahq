import { isDeepStrictEqual } from 'node:util';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { ConflictResolution, ConflictStatus } from '@hyllahq/api-types/conflictsContract';
import type { DatabaseAdapter } from '../../db/database';
import { setValueState, type WriteContext } from '../values/valueService';
import type { ConflictDb } from './db/conflictsDatabase';

export class ConflictNotFoundError extends Error {}

/** The conflict was resolved already, or its values changed since it was read. */
export class ConflictStaleError extends Error {}

const statusOf: Record<ConflictResolution, Exclude<ConflictStatus, 'open'>> = {
  accept: 'accepted',
  reject: 'rejected',
  dismiss: 'dismissed'
};

/** Where the two values of a conflict are stored: the hand edit, and the upstream source's. */
export const conflictAddresses = (conflict: ConflictDb) => {
  const address = {
    entityId: conflict.entity_id,
    attributeId: conflict.attribute_id,
    locale: conflict.locale,
    channel: conflict.channel
  };
  return {
    manual: { ...address, source: UI_SOURCE },
    upstream: { ...address, source: conflict.source }
  };
};

const candidateKey = (conflict: ConflictDb, source: string) => ({
  workspace_id: conflict.workspace_id,
  entity_id: conflict.entity_id,
  attribute_id: conflict.attribute_id,
  locale: conflict.locale,
  channel: conflict.channel,
  source
});

/**
 * Settles an open conflict. `accept` takes the upstream value by setting the value set by hand
 * aside (rejected, kept in history); `reject` keeps the value set by hand and rejects the upstream
 * one, which stays rejected until the source sends another; `dismiss` keeps both and leaves it to
 * precedence. Refused when the conflict is closed or its values are no longer the ones it holds.
 */
export const resolveConflict = async (
  db: DatabaseAdapter,
  context: WriteContext,
  id: string,
  resolution: ConflictResolution
): Promise<ConflictDb> =>
  db.core.transaction(async tx => {
    const conflict = await tx.conflicts.getConflict(context.workspaceId, id);
    if (!conflict) throw new ConflictNotFoundError('Conflict not found');
    if (conflict.status !== 'open') {
      throw new ConflictStaleError('The conflict has already been resolved');
    }
    const [manual, upstream] = await Promise.all([
      tx.values.getCandidate(candidateKey(conflict, UI_SOURCE)),
      tx.values.getCandidate(candidateKey(conflict, conflict.source))
    ]);
    const holds =
      manual?.state === 'active' &&
      upstream?.state === 'active' &&
      isDeepStrictEqual(manual.value, conflict.manual_value) &&
      isDeepStrictEqual(upstream.value, conflict.upstream_value);
    if (!holds) throw new ConflictStaleError('The values have changed; review the conflict again');

    // Closed first, so the change below does not close it as superseded
    const claimed = await tx.conflicts.closeConflict(
      context.workspaceId,
      id,
      statusOf[resolution],
      context.actor ?? null,
      new Date()
    );
    // Another resolution closed it after it was read; only that one may change the values
    if (!claimed) throw new ConflictStaleError('The conflict has already been resolved');
    const addresses = conflictAddresses(conflict);
    if (resolution === 'accept') {
      await setValueState(
        tx,
        {
          ...context,
          message: context.message ?? `Accepted the value from ${conflict.source}`
        },
        addresses.manual,
        'rejected'
      );
    } else if (resolution === 'reject') {
      await setValueState(
        tx,
        {
          ...context,
          message: context.message ?? 'Kept the value set by hand'
        },
        addresses.upstream,
        'rejected'
      );
    }
    return (await tx.conflicts.getConflict(context.workspaceId, id))!;
  });

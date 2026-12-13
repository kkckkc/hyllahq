import { isDeepStrictEqual } from 'node:util';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { ConflictResolution, ConflictStatus } from '@hyllahq/api-types/conflictsContract';
import type { DatabaseAdapter } from '../../db/database';
import { setValueState, type WriteContext } from '../values/valueService';
import { conflictRevision } from './conflictRevision';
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
 * precedence. Refused when the conflict is closed, its values have changed since the `revision`
 * reviewed, or they are no longer the ones it holds.
 */
export const resolveConflict = async (
  db: DatabaseAdapter,
  context: WriteContext,
  id: string,
  resolution: ConflictResolution,
  revision: string
): Promise<ConflictDb> =>
  db.core.transaction(async tx => {
    const conflict = await tx.conflicts.getConflict(context.workspaceId, id);
    if (!conflict) throw new ConflictNotFoundError('Conflict not found');
    if (conflict.status !== 'open') {
      throw new ConflictStaleError('The conflict has already been resolved');
    }
    const changed = () =>
      new ConflictStaleError('The values have changed; review the conflict again');
    if (revision !== conflictRevision(conflict.manual_value, conflict.upstream_value)) {
      throw changed();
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
    if (!holds) throw changed();

    // Closed first, so the change below does not close it as superseded. Fails when an import
    // updated the conflict after it was read above.
    const closed = await tx.conflicts.closeConflict(
      context.workspaceId,
      id,
      statusOf[resolution],
      context.actor ?? null,
      new Date(),
      conflict.updated_at
    );
    if (!closed) throw changed();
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

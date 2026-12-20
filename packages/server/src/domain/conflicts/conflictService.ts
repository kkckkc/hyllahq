import { isDeepStrictEqual } from 'node:util';
import { sourceRank, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { ConflictResolution, ConflictStatus } from '@hyllahq/api-types/conflictsContract';
import type { DatabaseAdapter } from '../../db/database';
import { policyOf } from '../attributes/attributePolicy';
import { recordAudit } from '../audit/auditService';
import { openChangeSet, recordHistory, valueTargetKey } from '../history/historyService';
import { resolveValue } from '../values/resolveValue';
import { sameScope } from '../values/valueScope';
import { setValueState, type WriteContext } from '../values/valueService';
import { conflictRevision } from './conflictRevision';
import type { ConflictDb } from './db/conflictsDatabase';

export class ConflictNotFoundError extends Error {}

/** The conflict was resolved already, or its values changed since it was read. */
export class ConflictStaleError extends Error {}

/** The record would not show the upstream value, even with the value set by hand set aside. */
export class ConflictBlockedError extends Error {}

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
    catalog: conflict.catalog,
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
  catalog: conflict.catalog,
  channel: conflict.channel,
  source
});

/** Writes the decision to keep both values to the record's history and the audit log. */
const recordDismissal = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  conflict: ConflictDb
) => {
  const { upstream: address } = conflictAddresses(conflict);
  const changeSet = await openChangeSet(tx, {
    workspaceId: context.workspaceId,
    actor: context.actor ?? null,
    token: context.token ?? null,
    job: context.job ?? null,
    source: context.changeSource ?? UI_SOURCE,
    message: context.message ?? `Dismissed the conflict with the value from ${conflict.source}`
  });
  const values = { manual_value: conflict.manual_value, upstream_value: conflict.upstream_value };
  await recordHistory(tx, changeSet, [
    {
      entityId: conflict.entity_id,
      kind: 'conflict',
      targetKey: valueTargetKey(address),
      old: { status: 'open', ...values },
      new: { status: 'dismissed', ...values }
    }
  ]);
  const attribute = await tx.attributes.getAttribute(context.workspaceId, conflict.attribute_id);
  const state = (status: ConflictStatus) => ({
    locale: conflict.locale,
    catalog: conflict.catalog,
    channel: conflict.channel,
    source: conflict.source,
    status
  });
  await recordAudit(tx, { workspaceId: context.workspaceId, changeSet }, [
    {
      kind: 'value',
      targetId: conflict.attribute_id,
      label: attribute?.code ?? conflict.attribute_id,
      action: 'update',
      entityId: conflict.entity_id,
      old: state('open'),
      new: state('dismissed')
    }
  ]);
};

/**
 * Brings the open conflicts of an attribute up to date after its values were converted in place.
 * Closes the ones that no longer hold and takes new snapshots for the rest. Never opens one, as a
 * converted value is not a change from upstream. The caller provides the transaction.
 */
export const reconcileOpenConflicts = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  attributeId: string,
  now: Date
) => {
  const open = await tx.conflicts.listConflicts(workspaceId, {
    status: 'open',
    attribute_id: attributeId
  });
  for (const conflict of open) {
    const [manual, upstream] = await Promise.all([
      tx.values.getCandidate(candidateKey(conflict, UI_SOURCE)),
      tx.values.getCandidate(candidateKey(conflict, conflict.source))
    ]);
    if (
      manual?.state !== 'active' ||
      upstream?.state !== 'active' ||
      isDeepStrictEqual(manual.value, upstream.value)
    ) {
      await tx.conflicts.closeConflict(workspaceId, conflict.id, 'superseded', null, now);
    } else if (
      !isDeepStrictEqual(manual.value, conflict.manual_value) ||
      !isDeepStrictEqual(upstream.value, conflict.upstream_value)
    ) {
      await tx.conflicts.upsertOpen({
        ...conflict,
        manual_value: manual.value,
        upstream_value: upstream.value,
        updated_at: now
      });
    }
  }
};

/**
 * Why the record would not show the upstream value once the value set by hand is set aside, and
 * what to do about it; null when it would. Another source holding the same value is fine.
 */
const acceptBlocker = async (tx: DatabaseAdapter, conflict: ConflictDb) => {
  const { workspace_id, entity_id, attribute_id, locale, catalog, channel, source } = conflict;
  const attribute = await tx.attributes.getAttribute(workspace_id, attribute_id);
  if (!attribute) return null;
  const { sources } = await policyOf(tx, workspace_id, attribute);
  const candidates = (await tx.values.listCandidates(workspace_id, [entity_id])).filter(
    candidate =>
      candidate.attribute_id === attribute_id &&
      sameScope(candidate, conflict) &&
      candidate.source !== UI_SOURCE
  );
  const shown = resolveValue({ chain: [entity_id], candidates, locale, catalog, channel, sources });
  if (shown && isDeepStrictEqual(shown.value, conflict.upstream_value)) return null;

  const rank = sourceRank(sources, source);
  if (!shown || rank === null) {
    return (
      `The source precedence of '${attribute.code}' does not let ${source} write it. ` +
      'Change the source precedence of the attribute first.'
    );
  }
  const winner = shown.from.source;
  const reason =
    sourceRank(sources, winner) === rank
      ? `${winner} has the same precedence as ${source} and comes first by name`
      : `${winner} takes precedence over ${source}`;
  const reviewable = (
    await tx.conflicts.listOpenAt({
      workspace_id,
      entity_id,
      attribute_id,
      locale,
      catalog,
      channel
    })
  ).some(open => open.source === winner);
  return (
    `The record would show the value from ${winner}, because ${reason}. ` +
    (reviewable
      ? `Choose Keep mine for ${winner} first, or change the source precedence of the attribute.`
      : 'Change the source precedence of the attribute first.')
  );
};

/**
 * Settles an open conflict. `accept` takes the upstream value by setting the value set by hand
 * aside (rejected, kept in history); `reject` keeps the value set by hand and rejects the upstream
 * one, which stays rejected until the source sends another; `dismiss` keeps both and leaves it to
 * precedence. Refused when the conflict is closed, its values have changed since the `revision`
 * reviewed, or they are no longer the ones it holds, and `accept` also when the record would then
 * show another value than the upstream one.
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
    if (resolution === 'accept') {
      const blocker = await acceptBlocker(tx, conflict);
      if (blocker !== null) throw new ConflictBlockedError(blocker);
    }

    // Closed first, so the change below does not close it as superseded
    const claimed = await tx.conflicts.closeConflict(
      context.workspaceId,
      id,
      statusOf[resolution],
      context.actor ?? null,
      new Date(),
      conflict.updated_at
    );
    // Another resolution or an import got there after it was read; change no values then
    if (!claimed) {
      throw new ConflictStaleError('The conflict was resolved or changed; review it again');
    }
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
    } else {
      await recordDismissal(tx, context, conflict);
    }
    return (await tx.conflicts.getConflict(context.workspaceId, id))!;
  });

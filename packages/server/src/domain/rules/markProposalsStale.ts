import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { HistoryKind } from '../history/db/historyDatabase';

/** Queues records for what rules propose for them to be worked out again, if any rule proposes on change. */
export const markRuleProposalsStale = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityIds: readonly string[]
) => {
  if (entityIds.length === 0) return;
  const rules = await db.rules.listRules(workspaceId);
  if (
    !rules.some(
      ({ status, definition }) =>
        status === 'active' && definition.output === 'propose' && definition.runs === 'on_change'
    )
  )
    return;
  await db.rules.markStale(workspaceId, entityIds, randomUUID(), new Date());
};

/**
 * Marks the records whose status changed, with those below them: nothing is proposed for one that is
 * archived, and it is again once the record is back.
 */
export const markStatusChangesStale = async (
  db: DatabaseAdapter,
  workspaceId: string,
  changes: readonly { entity_id: string; kind: HistoryKind; target_key: string }[]
) => {
  const ids = new Set(
    changes
      .filter(({ kind, target_key }) => kind === 'field' && target_key === 'status')
      .map(({ entity_id }) => entity_id)
  );
  // A set also visits what is added to it while it is iterated
  for (const id of ids) {
    for (const child of await db.entities.listEntities(workspaceId, { parent_id: id })) {
      ids.add(child.id);
    }
  }
  await markRuleProposalsStale(db, workspaceId, [...ids]);
};

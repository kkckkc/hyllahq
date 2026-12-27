import type { DatabaseAdapter } from '../../db/database';
import { subtree } from '../values/valueService';

export const ARCHIVED_COMMENT = 'The record was archived';

/**
 * What follows from a record being archived, however it was: its open reviews and the values at a
 * translation service are closed, and who did it is kept. Run in the transaction that archived it.
 */
export const onArchived = async (
  tx: DatabaseAdapter,
  workspace: string,
  entityId: string,
  actor: string | null
) => {
  await tx.listings.setArchiveDetails(workspace, entityId, {
    archived_by: actor,
    reason: null,
    note: null,
    redirect_url: null
  });
  const ids = await subtree(tx, workspace, entityId);
  const now = new Date();
  for (const request of await tx.changeRequests.listOpen(workspace, ids)) {
    // A draft is only its author's and a rule proposes again once the record is back, so those are
    // taken back rather than decided
    const withdrawn = request.status === 'draft' || request.rule_code !== null;
    await tx.changeRequests.updateRequest(
      {
        ...request,
        status: withdrawn ? 'withdrawn' : 'rejected',
        ...(withdrawn
          ? {}
          : { decided_by: actor, decided_at: now, decision_comment: ARCHIVED_COMMENT }),
        updated_at: now
      },
      request.status
    );
  }
  await tx.translations.cancelSentItems(workspace, ids);
};

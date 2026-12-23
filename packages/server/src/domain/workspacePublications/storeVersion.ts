import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import type { capturePublication } from './capturePublication';
import type { WorkspacePublicationDb } from './db/workspacePublicationsDatabase';
import { queueApply } from './queueApply';

/**
 * Completes a version with what was captured, and has it applied if the receiving workspace wants
 * that to be automatic. Call in a transaction that has the publication locked.
 */
export const storeVersion = async (
  tx: DatabaseAdapter,
  publication: WorkspacePublicationDb,
  number: number,
  { capture, items, assets }: Awaited<ReturnType<typeof capturePublication>>
) => {
  const { id } = publication;
  if (!(await tx.workspacePublications.completeCapture(id, number, capture))) {
    throw new PermanentJobError('The version could not be completed');
  }
  await tx.workspacePublications.insertItems(id, number, items);
  await tx.workspacePublications.insertAssets(id, number, assets);
  if (
    publication.status === 'active' &&
    publication.auto_apply &&
    publication.accepted_by !== null
  ) {
    await queueApply(tx, publication, number, { userId: publication.accepted_by, tokenId: null });
  }
};

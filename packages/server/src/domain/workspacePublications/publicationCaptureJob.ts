import { PUBLICATION_CAPTURE_JOB_TYPE } from '@hyllahq/api-types/workspacePublicationsContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { capturePublication } from './capturePublication';
import { previousRecords } from './keptRecords';
import { jobCaller, mayPublish } from './publicationAccess';
import { queueApply } from './queueApply';
import { resolveSelections } from './resolveSelections';

export const publicationCaptureJobType = {
  type: PUBLICATION_CAPTURE_JOB_TYPE,
  payloadSchema: z.object({ publication_id: z.string(), number: z.number().int() })
};

/**
 * Captures a version of what a workspace publishes, and has it applied if the receiving workspace
 * wants that to be automatic.
 */
export const createPublicationCaptureJob = (
  db: DatabaseAdapter
): JobDefinition<z.infer<typeof publicationCaptureJobType.payloadSchema>> => ({
  ...publicationCaptureJobType,
  handler: async ({ runId, workspaceId, payload, signal, checkpoint, commitChunk }) => {
    if (checkpoint !== null) return null;
    const { publication_id: id, number } = payload;
    const version = await db.workspacePublications.getVersion(id, number);
    if (version?.capture_run_id !== runId || workspaceId === null) {
      throw new PermanentJobError('The publication is gone');
    }
    const caller = { workspaceId, userId: version.created_by, tokenId: version.token_id };

    const { capture, items, assets } = await db.core
      .readSnapshot(async tx => {
        const publication = await tx.workspacePublications.getPublication(id);
        if (publication === null) throw new PermanentJobError('The publication is gone');
        const { access } = await jobCaller(tx, caller, mayPublish);
        const selections = await resolveSelections(
          tx,
          publication.workspace_id,
          publication.selections
        );
        const previous = await previousRecords(tx, id);
        return capturePublication(tx, access, { ...publication, selections }, previous.ids, signal);
      })
      .catch(error => {
        if (error instanceof ORPCError) throw new PermanentJobError(error.message);
        throw error;
      });

    await commitChunk(async tx => {
      if ((await tx.jobs.getRunForUpdate(runId))?.cancel_requested_at != null) {
        throw new CancelledJobError();
      }
      signal.throwIfAborted();
      const publication = await tx.workspacePublications.getPublicationForUpdate(id);
      if (publication === null) throw new PermanentJobError('The publication is gone');
      await jobCaller(tx, caller, mayPublish);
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
        await queueApply(tx, publication, number, {
          userId: publication.accepted_by,
          tokenId: null
        });
      }
      return { checkpoint: number, done: items.length, total: items.length };
    });
    return { records: items.length };
  }
});

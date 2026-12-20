import { PUBLICATION_APPLY_JOB_TYPE } from '@hyllahq/api-types/workspacePublicationsContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { enqueueJob } from '../jobs/enqueueJob';
import type { WorkspacePublicationDb } from './db/workspacePublicationsDatabase';

export const publicationApplyJobType = {
  type: PUBLICATION_APPLY_JOB_TYPE,
  payloadSchema: z.object({
    publication_id: z.string(),
    number: z.number().int(),
    /** Skips the schema and assets, for applying a version again with other mappings. */
    content_only: z.boolean().optional()
  })
};

/** Has a version applied in the receiving workspace, as the user. Call in a transaction. */
export const queueApply = async (
  tx: DatabaseAdapter,
  publication: WorkspacePublicationDb,
  number: number,
  caller: { userId: string; tokenId: string | null },
  { contentOnly = false } = {}
) => {
  const run = await enqueueJob(
    tx,
    publicationApplyJobType,
    { publication_id: publication.id, number, ...(contentOnly ? { content_only: true } : {}) },
    { workspaceId: publication.target_workspace_id, createdBy: caller.userId }
  );
  await tx.workspacePublications.setApplyRun(publication.id, number, {
    run_id: run.id,
    token_id: caller.tokenId
  });
};

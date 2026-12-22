import { AI_EXTRACT_JOB_TYPE, BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { bulkRunPayloadShape } from '@hyllahq/api-types/bulkActionsContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { mapLimited } from '../../utils/mapLimited';
import { availableProviders, type AiDependencies } from '../ai/aiProviders';
import { recordNames } from '../bulkActions/runRecords';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { runAccess } from '../transfers/transferSupport';
import { rightOnRecord } from '../workspace/recordAccess';
import { askExtraction } from './extractionService';
import { suggestionHttpError } from './suggestionErrors';
import { storeProposal } from './suggestionService';

export const extractPayloadSchema = z.object({
  /** The selected records as they were when the run was started */
  ids: z.array(z.string()),
  locale: z.string().nullable(),
  attribute_ids: z.array(z.string()).nullable(),
  missing_only: z.boolean(),
  instructions: z.string().nullable(),
  ...bulkRunPayloadShape
});
export type ExtractPayload = z.infer<typeof extractPayloadSchema>;

/** Records per chunk; each asks the provider once per file. */
export const EXTRACT_CHUNK_RECORDS = 4;
const CONCURRENCY = 2;

type Problem = Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>;

/**
 * Extracts values from the files of the selected records, as proposals to review. The run acts
 * with the rights of the user who started it. A record it cannot read, and each file of a record
 * that could not be read, is reported.
 */
export const createExtractJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): JobDefinition<ExtractPayload> => ({
  type: AI_EXTRACT_JOB_TYPE,
  payloadSchema: extractPayloadSchema,
  maxAttempts: 2,
  handler: async context => {
    const { payload, signal } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const provider = (await availableProviders(db, workspaceId, dependencies)).find(
      candidate => candidate.code === BUILT_IN_AI_PROVIDER
    );
    if (!provider?.extract) throw new PermanentJobError('The AI model is unavailable');
    const writer = { workspaceId, actor: userId };

    let index = (context.checkpoint as { index: number } | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.ids.length,
        checkpoint: { index: 0 }
      }));
    }

    const extract = async (entityId: string) => {
      const problems: Problem[] = [];
      const problem = (code: string, message: string) =>
        problems.push({ entity_id: entityId, field: null, code, message });
      const nothing = { entityId, proposals: [], problems };
      const entity = await db.entities.getEntity(workspaceId, entityId);
      if (!entity) {
        problem('unknown_record', 'The record was deleted');
        return nothing;
      }
      if ((await rightOnRecord(db, access, workspaceId, entityId, 'data.edit')) !== 'allowed') {
        problem('forbidden', 'You do not have access to change this record');
        return nothing;
      }
      try {
        const { proposals, files } = await askExtraction(db, writer, provider, entity, {
          locale: payload.locale,
          attributeIds: payload.attribute_ids,
          missingOnly: payload.missing_only,
          instructions: payload.instructions,
          access,
          storage: dependencies.storage,
          timeoutMs: dependencies.config.timeoutMs,
          signal,
          external: dependencies.external
        });
        for (const file of files) {
          if (file.status !== 'read') problem('unreadable_file', `${file.name}: ${file.error}`);
        }
        return { entityId, proposals, problems };
      } catch (error) {
        if (signal.aborted) throw error;
        const answer = suggestionHttpError(error);
        if (!(answer instanceof ORPCError)) throw error;
        problem('ai_failed', answer.message);
        return nothing;
      }
    };

    while (index < payload.ids.length) {
      signal.throwIfAborted();
      const chunk = payload.ids.slice(index, index + EXTRACT_CHUNK_RECORDS);
      index += chunk.length;
      const checkpoint = { index };
      const outcomes = await mapLimited(chunk, CONCURRENCY, extract);
      await context.commitChunk(async tx => {
        let changed = 0;
        let failed = 0;
        let unchanged = 0;
        const problems: Problem[] = [];
        for (const outcome of outcomes) {
          let stored = 0;
          for (const proposal of outcome.proposals) {
            try {
              await tx.core.savepoint(savepoint => storeProposal(savepoint, proposal));
              stored++;
            } catch (error) {
              const answer = suggestionHttpError(error);
              if (!(answer instanceof ORPCError)) throw error;
              outcome.problems.push({
                entity_id: outcome.entityId,
                field: proposal.attribute_id,
                code: 'conflict',
                message: answer.message
              });
            }
          }
          if (outcome.problems.length > 0) failed++;
          if (stored > 0) changed++;
          else if (outcome.problems.length === 0) unchanged++;
          problems.push(...outcome.problems);
        }
        const nameOf = await recordNames(
          tx,
          access,
          workspaceId,
          problems.map(problem => problem.entity_id!)
        );
        return {
          done: chunk.length,
          changed,
          failed,
          unchanged,
          checkpoint,
          errors: problems.map(problem => ({
            ...problem,
            record_ref: nameOf(problem.entity_id!),
            record_key: null
          }))
        };
      });
    }
    return null;
  }
});

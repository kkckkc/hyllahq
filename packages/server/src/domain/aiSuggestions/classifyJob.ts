import { AI_CLASSIFY_JOB_TYPE, aiClassificationKindSchema } from '@hyllahq/api-types/aiContract';
import { bulkRunPayloadShape } from '@hyllahq/api-types/bulkActionsContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { availableProviders, type AiDependencies } from '../ai/aiProviders';
import { recordNames } from '../bulkActions/runRecords';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { runAccess } from '../transfers/transferSupport';
import { rightOnRecord, viewableValues } from '../workspace/recordAccess';
import {
  type AskedClassification,
  askClassification,
  storeClassification
} from './classificationService';
import { suggestionHttpError } from './suggestionErrors';

export const classifyPayloadSchema = z.object({
  /** The selected records as they were when the run was started */
  ids: z.array(z.string()),
  kinds: z.array(aiClassificationKindSchema).min(1),
  /** The category tree; the master taxonomy when null */
  tree: z.string().nullable(),
  provider: z.string(),
  instructions: z.string().nullable(),
  ...bulkRunPayloadShape
});
export type ClassifyPayload = z.infer<typeof classifyPayloadSchema>;

/** Records per chunk; the provider is asked for several of them at once. */
export const CLASSIFY_CHUNK_RECORDS = 8;
/** How many requests to the provider are made at once. */
const CONCURRENCY = 4;

type Checkpoint = { index: number };

type Outcome =
  | { entityId: string; answer: AskedClassification }
  | { entityId: string; problem: string; code: string };

/** Runs `work` over the items, at most `limit` at a time, keeping their order. */
const mapLimited = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>
) => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/**
 * Classifies the selected records, storing what the provider proposes for people to review.
 * Nothing on the records changes. The run acts with the rights of the user who started it, and a
 * record it can no longer edit, or that the provider could not classify, is reported and skipped.
 */
export const createClassifyJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): JobDefinition<ClassifyPayload> => ({
  type: AI_CLASSIFY_JOB_TYPE,
  payloadSchema: classifyPayloadSchema,
  // Each attempt asks the provider again; a failure of one record does not fail the run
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
      candidate => candidate.code === payload.provider
    );
    if (!provider?.classify) {
      throw new PermanentJobError(`The AI provider '${payload.provider}' cannot classify records`);
    }
    const classifier = { workspaceId, actor: userId };

    let index = (context.checkpoint as Checkpoint | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.ids.length,
        checkpoint: { index: 0 } satisfies Checkpoint
      }));
    }

    const classify = async (entityId: string): Promise<Outcome> => {
      const entity = await db.entities.getEntity(workspaceId, entityId);
      if (!entity) return { entityId, code: 'unknown_record', problem: 'The record was deleted' };
      if ((await rightOnRecord(db, access, workspaceId, entityId, 'data.edit')) !== 'allowed') {
        return {
          entityId,
          code: 'forbidden',
          problem: 'You do not have access to change this record'
        };
      }
      try {
        const answer = await askClassification(db, classifier, provider, entity, {
          kinds: payload.kinds,
          tree: payload.tree ?? undefined,
          instructions: payload.instructions,
          readable: await viewableValues(db, access, workspaceId, entityId),
          timeoutMs: dependencies.config.timeoutMs,
          signal
        });
        return { entityId, answer };
      } catch (error) {
        if (signal.aborted) throw error;
        const answer = suggestionHttpError(error);
        if (!(answer instanceof ORPCError)) throw error;
        const cause = answer.cause instanceof Error ? `: ${answer.cause.message}` : '';
        return { entityId, code: 'ai_failed', problem: `${answer.message}${cause}` };
      }
    };

    while (index < payload.ids.length) {
      signal.throwIfAborted();
      const chunk = payload.ids.slice(index, index + CLASSIFY_CHUNK_RECORDS);
      index += chunk.length;
      const next: Checkpoint = { index };
      const outcomes = await mapLimited(chunk, CONCURRENCY, classify);
      await context.commitChunk(async tx => {
        const problems: Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>[] = [];
        let changed = 0;
        let unchanged = 0;
        for (const outcome of outcomes) {
          if ('problem' in outcome) {
            problems.push({
              entity_id: outcome.entityId,
              field: null,
              code: outcome.code,
              message: outcome.problem
            });
            continue;
          }
          try {
            await tx.core.savepoint(savepoint =>
              storeClassification(savepoint, classifier, outcome.answer)
            );
          } catch (error) {
            // Another classification of the record was stored meanwhile
            if (!(error instanceof DatabaseError) || error.code !== 'unique') throw error;
            problems.push({
              entity_id: outcome.entityId,
              field: null,
              code: 'conflict',
              message: 'Another classification of the record was made at the same time'
            });
            continue;
          }
          if (outcome.answer.proposals.length > 0) changed++;
          else unchanged++;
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
          failed: problems.length,
          unchanged,
          errors: problems.map(problem => ({
            ...problem,
            record_ref: nameOf(problem.entity_id!),
            record_key: null
          })),
          checkpoint: next
        };
      });
    }
    return null;
  }
});

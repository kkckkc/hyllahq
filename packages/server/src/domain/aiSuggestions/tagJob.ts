import { AI_TAG_JOB_TYPE, BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { bulkRunPayloadShape } from '@hyllahq/api-types/bulkActionsContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { mapLimited } from '../../utils/mapLimited';
import { availableProviders, type AiDependencies } from '../ai/aiProviders';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { runAccess } from '../transfers/transferSupport';
import { suggestionHttpError } from './suggestionErrors';
import { askTags, storeTags } from './tagService';

export const tagPayloadSchema = z.object({
  /** The images as they were selected when the run was started */
  asset_ids: z.array(z.string()),
  ...bulkRunPayloadShape
});
export type TagPayload = z.infer<typeof tagPayloadSchema>;

const CHUNK_ASSETS = 8;
const CONCURRENCY = 4;

/** Suggests tags for the selected images, as proposals to review. */
export const createTagJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): JobDefinition<TagPayload> => ({
  type: AI_TAG_JOB_TYPE,
  payloadSchema: tagPayloadSchema,
  maxAttempts: 2,
  handler: async context => {
    const { payload, signal } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    if (!authorize(access, 'data.edit')) {
      throw new PermanentJobError('You no longer have access to change assets');
    }
    const provider = (await availableProviders(db, workspaceId, dependencies)).find(
      candidate => candidate.code === BUILT_IN_AI_PROVIDER
    );
    if (!provider?.tag) throw new PermanentJobError('The AI model is unavailable');
    const writer = { workspaceId, actor: userId };

    let index = (context.checkpoint as { index: number } | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.asset_ids.length,
        checkpoint: { index: 0 }
      }));
    }

    const tag = async (assetId: string) => {
      const asset = await db.assets.getAsset(workspaceId, assetId);
      if (!asset) {
        return { assetId, name: assetId, problem: 'The asset was deleted' };
      }
      try {
        const proposals = await askTags(db, writer, provider, asset, {
          storage: dependencies.storage,
          timeoutMs: dependencies.config.timeoutMs,
          signal,
          external: dependencies.external
        });
        return { assetId, name: asset.name, proposals };
      } catch (error) {
        if (signal.aborted) throw error;
        const answer = suggestionHttpError(error);
        if (!(answer instanceof ORPCError)) throw error;
        return { assetId, name: asset.name, problem: answer.message };
      }
    };

    while (index < payload.asset_ids.length) {
      signal.throwIfAborted();
      const chunk = payload.asset_ids.slice(index, index + CHUNK_ASSETS);
      index += chunk.length;
      const checkpoint = { index };
      const outcomes = await mapLimited(chunk, CONCURRENCY, tag);
      await context.commitChunk(async tx => {
        const errors: JobRecordErrorInput[] = [];
        let changed = 0;
        let unchanged = 0;
        const failed = (name: string, message: string) =>
          errors.push({
            entity_id: null,
            field: null,
            code: 'ai_failed',
            message,
            record_ref: name,
            record_key: null
          });
        for (const { assetId, name, proposals, problem } of outcomes) {
          if (!proposals) {
            failed(name, problem!);
            continue;
          }
          try {
            await tx.core.savepoint(savepoint =>
              storeTags(savepoint, writer, assetId, provider.code, proposals)
            );
          } catch (error) {
            const answer = suggestionHttpError(error);
            if (!(answer instanceof ORPCError)) throw error;
            failed(name, answer.message);
            continue;
          }
          if (proposals.length > 0) changed++;
          else unchanged++;
        }
        return {
          done: chunk.length,
          changed,
          failed: errors.length,
          unchanged,
          errors,
          checkpoint
        };
      });
    }
    return null;
  }
});

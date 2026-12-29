import {
  AI_GENERATE_CONTENT_JOB_TYPE,
  BUILT_IN_AI_PROVIDER,
  generateContentOptionsSchema
} from '@hyllahq/api-types/aiContract';
import { bulkRunPayloadShape } from '@hyllahq/api-types/bulkActionsContract';
import { contentGenerationSchema } from '@hyllahq/api-types/channelsContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { availableProviders, type AiDependencies } from '../ai/aiProviders';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import { recordNames } from '../bulkActions/runRecords';
import { channelScope } from '../channels/channelScope';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { runAccess } from '../transfers/transferSupport';
import { readValues } from '../values/valueService';
import {
  groupsByAttribute,
  recordCatalogs,
  rightOnRecord,
  viewableValues
} from '../workspace/recordAccess';
import { contentInstructions, contentValue } from './contentGeneration';
import { contentAttribute, createContentPlanner, emptyKinds } from './contentPlan';
import { suggestionHttpError } from './suggestionErrors';
import { askValue, storeProposal } from './suggestionService';

export const generateContentPayloadSchema = generateContentOptionsSchema.extend({
  ids: z.array(z.string()),
  generation: contentGenerationSchema,
  ...bulkRunPayloadShape
});
type Payload = z.infer<typeof generateContentPayloadSchema>;
type Problem = Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>;

export const createGenerateContentJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): JobDefinition<Payload> => ({
  type: AI_GENERATE_CONTENT_JOB_TYPE,
  payloadSchema: generateContentPayloadSchema,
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
    if (!provider) throw new PermanentJobError('The AI model is unavailable');
    const channel = await db.locales.getChannel(workspaceId, payload.channel);
    if (
      !channel?.locale_codes.includes(payload.locale) ||
      !(await db.locales.getLocale(workspaceId, payload.locale))?.enabled
    ) {
      throw new PermanentJobError('The channel or locale is no longer available');
    }
    const attributes = await db.attributes.listAttributes(workspaceId, false);
    const groups = await groupsByAttribute(db, workspaceId);
    const writer = { workspaceId, actor: userId };
    const planner =
      payload.fill &&
      (await createContentPlanner(db, access, workspaceId, {
        channel,
        locale: payload.locale,
        kinds: payload.kinds,
        generation: payload.generation,
        keepFallbacks: payload.fill.keep_fallbacks
      }));
    const ask = async (entityId: string) => {
      const proposals: AiProposalDb[] = [];
      const errors: Problem[] = [];
      const problem = (field: string | null, message: string, code = 'ai_failed') =>
        errors.push({ entity_id: entityId, field, code, message });
      const catalogs = await recordCatalogs(db, workspaceId, entityId);
      if (!catalogs || (await channelScope(db, channel, [entityId]))(entityId, catalogs) !== null) {
        problem(null, 'The record is no longer available in the channel', 'unknown_record');
        return { entityId, proposals, errors };
      }
      const readable = await viewableValues(db, access, workspaceId, entityId);
      // What was typed or suggested since the run was started is left alone
      const [plan] = planner ? await planner.plan([entityId]) : [];
      for (const kind of plan ? emptyKinds(plan, payload.kinds) : payload.kinds) {
        signal.throwIfAborted();
        const target = payload.generation[kind];
        if (!target) continue;
        const attribute = contentAttribute(attributes, payload.generation, kind);
        if (!attribute) {
          problem(target.attribute, 'The content attribute is unavailable');
          continue;
        }
        if (
          (await rightOnRecord(db, access, workspaceId, entityId, 'data.edit', {
            locale: payload.locale,
            catalog: '',
            channel: payload.channel,
            attributeGroups: groups.get(attribute.id) ?? []
          })) !== 'allowed' ||
          !readable(attribute.id, payload.locale)
        ) {
          problem(target.attribute, 'You do not have access to change this value', 'forbidden');
          continue;
        }
        try {
          if (payload.missing_only && !plan) {
            const values = await readValues(
              db,
              workspaceId,
              entityId,
              { locale: payload.locale, channel: payload.channel },
              { readable }
            );
            if (
              values.some(
                value =>
                  value.attribute_id === attribute.id &&
                  value.from.locale === payload.locale &&
                  value.from.channel === payload.channel
              )
            )
              continue;
          }
          proposals.push(
            await askValue(
              db,
              writer,
              provider,
              attribute,
              {
                entityId,
                attributeId: attribute.id,
                locale: payload.locale,
                channel: payload.channel
              },
              {
                instructions: contentInstructions(payload.generation, kind, payload.instructions),
                readable,
                timeoutMs: dependencies.config.timeoutMs,
                signal,
                transform: value =>
                  contentValue(payload.generation, kind, value, attribute.type === 'rich_text')
              }
            )
          );
        } catch (error) {
          if (signal.aborted) throw error;
          const answer = suggestionHttpError(error);
          if (!(answer instanceof ORPCError)) throw error;
          problem(target.attribute, answer.message);
        }
      }
      return { entityId, proposals, errors };
    };
    let index = (context.checkpoint as { index: number } | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.ids.length,
        checkpoint: { index: 0 }
      }));
    }
    while (index < payload.ids.length) {
      signal.throwIfAborted();
      const chunk = payload.ids.slice(index, index + 4);
      const outcomes = await Promise.all(chunk.map(ask));
      index += chunk.length;
      const checkpoint = { index };
      await context.commitChunk(async tx => {
        let changed = 0;
        let failed = 0;
        let unchanged = 0;
        const errors: Problem[] = [];
        for (const outcome of outcomes) {
          let stored = 0;
          for (const proposal of outcome.proposals) {
            try {
              await tx.core.savepoint(savepoint => storeProposal(savepoint, proposal));
              stored++;
            } catch (error) {
              const answer = suggestionHttpError(error);
              if (!(answer instanceof ORPCError)) throw error;
              outcome.errors.push({
                entity_id: outcome.entityId,
                field: proposal.attribute_id,
                code: 'conflict',
                message: answer.message
              });
            }
          }
          if (outcome.errors.length) failed++;
          if (stored) changed++;
          else if (!outcome.errors.length) unchanged++;
          errors.push(...outcome.errors);
        }
        const nameOf = await recordNames(
          tx,
          access,
          workspaceId,
          errors.map(problem => problem.entity_id!)
        );
        return {
          done: chunk.length,
          changed,
          failed,
          unchanged,
          checkpoint,
          errors: errors.map(problem => ({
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

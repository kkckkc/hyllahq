import { AI_ANOMALY_KIND, ANOMALY_AI_JOB_TYPE } from '@hyllahq/api-types/anomaliesContract';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { type AiDependencies, type AvailableProvider, availableProviders } from '../ai/aiProviders';
import { type Consistency, UnreadableAnswerError } from '../ai/llmConsistency';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { isValueRefusal, parseForAttribute, requireWritable } from '../values/valueService';
import {
  type CheckedRecord,
  consistencyRequest,
  lineage,
  recordsToCheck
} from './consistencyInput';
import type { AnomalyDb } from './db/anomaliesDatabase';
import type { DetectorRecord, Observation } from './detectors';
import { observationsOf, toAnomaly } from './observations';

const logger = createLogger('anomalies');

/** How many records one call of the model is about, and how many calls run at once. */
const RECORDS_PER_CALL = 5;
const CALLS_AT_ONCE = 4;
/** The provider is taken to be down after this many failed calls in a row. */
const MAX_FAILURES = 3;

export const anomalyAiPayloadSchema = z.object({});

/** The provider that checks the workspace, or null when the check is off or has no model. */
const checkingProvider = async (
  db: DatabaseAdapter,
  workspaceId: string,
  dependencies: AiDependencies
) => {
  const config = await db.ai.getConfig(workspaceId);
  if (!config?.anomaly_check) return null;
  const provider = (await availableProviders(db, workspaceId, dependencies)).find(
    candidate => candidate.code === BUILT_IN_AI_PROVIDER
  );
  return provider?.checkRecords
    ? { check: provider.checkRecords, limit: config.anomaly_check_max_records }
    : null;
};

/** Queues the AI check of a workspace that wants one, unless the last is still waiting or running. */
export const enqueueAiCheck = async (
  db: DatabaseAdapter,
  workspaceId: string,
  dependencies: AiDependencies,
  createdBy: string | null
) => {
  if ((await checkingProvider(db, workspaceId, dependencies)) === null) return;
  await db.core.transaction(async tx => {
    const last = (await tx.anomalies.getScan(workspaceId))?.run_id;
    const run = last ? await tx.jobs.getRun(last) : null;
    if (
      run?.job_type === ANOMALY_AI_JOB_TYPE &&
      (run.status === 'queued' || run.status === 'running')
    ) {
      return;
    }
    const queued = await enqueueJob(
      tx,
      { type: ANOMALY_AI_JOB_TYPE, payloadSchema: anomalyAiPayloadSchema },
      {},
      { workspaceId, ...(createdBy === null ? {} : { createdBy }) }
    );
    await tx.anomalies.setScanRun(workspaceId, queued.id);
  });
};

/** The value to offer instead: one that accepting it could store, and that changes something. */
const usableFix = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeDb,
  observation: Observation,
  fix: { value: unknown } | undefined
) => {
  if (fix === undefined) return {};
  try {
    await requireWritable(db, workspaceId, {
      entityId: observation.entity_id,
      attributeId: attribute.id,
      locale: observation.locale,
      catalog: observation.catalog,
      channel: observation.channel,
      source: aiSource(BUILT_IN_AI_PROVIDER)
    });
    const value = await parseForAttribute(db, workspaceId, attribute, fix.value);
    return isDeepStrictEqual(value, observation.value) ? {} : { fix: { value } };
  } catch (error) {
    if (!(error instanceof Error) || !isValueRefusal(error)) throw error;
    return {};
  }
};

type Checkpoint = { used: number };

/**
 * Has the model look for values that contradict each other within a record. Only records that are
 * new or have changed since they were last checked are given to it, at most as many as the
 * workspace allows for each scan; the others wait for the next one.
 */
export const createAnomalyAiJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): JobDefinition<z.infer<typeof anomalyAiPayloadSchema>> => ({
  type: ANOMALY_AI_JOB_TYPE,
  payloadSchema: anomalyAiPayloadSchema,
  handler: async context => {
    const { workspaceId, signal } = context;
    if (workspaceId === null) throw new PermanentJobError('The check needs a workspace');
    const checking = await checkingProvider(db, workspaceId, dependencies);
    if (checking === null) return { checked: 0, found: 0 };

    const attributes = new Map(
      (await db.attributes.listAttributes(workspaceId, false)).map(a => [a.id, a])
    );
    const records = new Map<string, DetectorRecord>(
      (await db.entities.listEntities(workspaceId, {}))
        .filter(entity => entity.status !== 'archived')
        .map(entity => [entity.id, entity])
    );
    const seen = new Map(
      (await db.anomalies.listAiChecks(workspaceId)).map(c => [c.entity_id, c.content_hash])
    );
    const pending = recordsToCheck(
      records.keys(),
      records,
      attributes,
      await observationsOf(db, workspaceId, [...records.keys()])
    ).filter(record => seen.get(record.id) !== record.content_hash);

    // Counts across retries, so that a run never costs more than the limit
    let used = (context.checkpoint as Checkpoint | null)?.used ?? 0;
    const queue = pending.slice(0, Math.max(0, checking.limit - used));
    let waiting = pending.length;
    let found = 0;
    let checked = 0;
    let failures = 0;
    const total = used + queue.length;
    await context.commitChunk(async tx => {
      await tx.anomalies.setAiWaiting(workspaceId, waiting);
      return { done: 0, total, checkpoint: { used } };
    });

    const roundSize = RECORDS_PER_CALL * CALLS_AT_ONCE;
    for (let start = 0; start < queue.length && failures < MAX_FAILURES; start += roundSize) {
      signal.throwIfAborted();
      const round = queue.slice(start, start + roundSize);
      const batches = Array.from(
        { length: Math.ceil(round.length / RECORDS_PER_CALL) },
        (_, index) => round.slice(index * RECORDS_PER_CALL, (index + 1) * RECORDS_PER_CALL)
      );
      const outcomes = await Promise.all(
        batches.map(batch =>
          askAbout(batch, attributes, checking.check, dependencies.config.timeoutMs, signal)
        )
      );
      for (const outcome of outcomes) {
        failures = outcome === null ? failures + 1 : 0;
        if (failures >= MAX_FAILURES) break;
      }
      const answered = outcomes.flatMap((outcome, index) =>
        outcome === null ? [] : [{ batch: batches[index]!, contradictions: outcome }]
      );
      used += round.length;

      let foundNow = 0;
      let checkedNow = 0;
      await context.commitChunk(async tx => {
        const asked = answered.flatMap(({ batch }) => batch);
        // What changed while the model was asked is left for the next scan
        const ids = [...new Set(asked.flatMap(record => lineage(records, record.id)))];
        const current = new Map(
          recordsToCheck(
            asked.map(record => record.id),
            records,
            attributes,
            await observationsOf(tx, workspaceId, ids)
          ).map(record => [record.id, record.content_hash])
        );
        const unchanged = new Map(
          asked
            .filter(record => current.get(record.id) === record.content_hash)
            .map(record => [record.id, record])
        );
        const now = new Date();
        const findings: AnomalyDb[] = [];
        for (const { observation, related, reason, model, fix } of answered.flatMap(
          answer => answer.contradictions
        )) {
          if (!unchanged.has(observation.entity_id)) continue;
          const attribute = attributes.get(observation.attribute_id)!;
          const detail = {
            reason,
            model,
            ...(await usableFix(tx, workspaceId, attribute, observation, fix))
          };
          findings.push(
            toAnomaly(
              workspaceId,
              { observation, kind: AI_ANOMALY_KIND, currency: '', detail },
              now,
              related.attribute_id
            )
          );
        }
        await tx.anomalies.saveAiChecks(
          workspaceId,
          [...unchanged.values()].map(({ id, content_hash }) => ({ entity_id: id, content_hash })),
          findings,
          now
        );
        foundNow = findings.length;
        checkedNow = unchanged.size;
        await tx.anomalies.setAiWaiting(workspaceId, waiting - checkedNow);
        return {
          done: round.length,
          failed: round.length - asked.length,
          changed: foundNow,
          checkpoint: { used }
        };
      });
      waiting -= checkedNow;
      checked += checkedNow;
      found += foundNow;
    }
    if (failures >= MAX_FAILURES) {
      throw new PermanentJobError('The AI model could not be asked; the next scan tries again');
    }
    return { checked, found, waiting };
  }
});

/** What the model finds in some records; null when it could not be asked. */
const askAbout = async (
  batch: readonly CheckedRecord[],
  attributes: ReadonlyMap<string, AttributeDb>,
  check: NonNullable<AvailableProvider['checkRecords']>,
  timeoutMs: number,
  signal: AbortSignal
) => {
  const { request, numbered } = consistencyRequest(batch, attributes);
  let answer: Consistency;
  try {
    answer = await check(request, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof UnreadableAnswerError) {
      // Counts as checked: asking the same again would cost the same and hardly go better
      logger.warn(error.message);
      return [];
    }
    logger.warn(`The AI model could not check records: ${(error as Error).message}`);
    return null;
  }
  return answer.contradictions.map(({ value, related, reason, fix }) => ({
    observation: numbered.get(value)!,
    related: numbered.get(related)!,
    reason,
    model: answer.model,
    fix
  }));
};

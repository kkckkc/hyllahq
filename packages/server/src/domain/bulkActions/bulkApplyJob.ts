import {
  BULK_APPLY_JOB_TYPE,
  type BulkApplyPayload,
  bulkApplyPayloadSchema
} from '@hyllahq/api-types/bulkActionsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { writeValues } from '../records/bulkWrite';
import { runAccess } from '../transfers/transferSupport';
import type { ValueScope } from '../values/valueScope';
import { notifyRunProposed, proposeForRun } from '../changeRequests/runProposals';
import { labelOf, notifyFinished } from './bulkNotifications';
import { changing, createPlanner, type RecordPlan, SKIP_MESSAGES } from './planRecord';
import { recordNames } from './runRecords';

/** Selected records per transaction. Small enough that a SQLite transaction stays short. */
export const BULK_CHUNK_RECORDS = 20;

/** How many of the selected records have been handled. */
type Checkpoint = { index: number };

type Problem = Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>;

/**
 * Applies a bulk action to the selected records and what is below them. Each record is one version
 * of its own, so one that is refused does not stop the rest. What the change policy has the user
 * propose is submitted for approval, in a change request for each record. The run acts with the
 * rights of the user who started it.
 */
export const createBulkApplyJob = (db: DatabaseAdapter): JobDefinition<BulkApplyPayload> => ({
  type: BULK_APPLY_JOB_TYPE,
  payloadSchema: bulkApplyPayloadSchema,
  handler: async context => {
    const { payload, runId } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const writer = {
      workspaceId,
      actor: userId,
      token: payload.token_id,
      job: runId,
      message: `Bulk action: ${payload.label}`
    };
    const proposer = { workspaceId, userId, token: payload.token_id, access };
    const codes = new Map(
      (await db.attributes.listAttributes(workspaceId, true)).map(a => [a.id, a.code])
    );
    const fieldOf = (attributeId: string, { locale, catalog, channel }: ValueScope) =>
      `${codes.get(attributeId) ?? attributeId}:${locale}:${catalog}:${channel}`;

    let index = (context.checkpoint as Checkpoint | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.ids.length,
        checkpoint: { index: 0 } satisfies Checkpoint
      }));
    }

    /** Writes what one record was planned to get. */
    const apply = async (tx: DatabaseAdapter, plan: RecordPlan) => {
      const entityId = plan.entityId;
      const problems: Problem[] = plan.skips.map(skip => ({
        entity_id: entityId,
        field: skip.attributeId === null ? null : fieldOf(skip.attributeId, skip),
        code: skip.reason,
        message: SKIP_MESSAGES[skip.reason]
      }));
      const nothing = { problems, changed: false, proposed: false, failed: false };
      if (plan.writes.length + plan.proposals.length === 0) {
        return { ...nothing, skipped: problems.length > 0 };
      }
      try {
        return await tx.core.savepoint(async savepoint => {
          const changed =
            plan.writes.length > 0 &&
            (await writeValues(savepoint, writer, entityId, plan.writes, false)).status ===
              'updated';
          const wanted = await changing(savepoint, writer, entityId, plan.proposals);
          await proposeForRun(savepoint, proposer, runId, entityId, payload.label, wanted);
          const proposed = wanted.length > 0;
          return { ...nothing, changed, proposed, skipped: !changed && !proposed };
        });
      } catch (error) {
        if (!(error instanceof ORPCError)) throw error;
        const data = error.data as { field_errors?: Record<string, string> } | undefined;
        const fields = Object.entries(data?.field_errors ?? {});
        for (const [key, message] of fields.length > 0 ? fields : [['', error.message]]) {
          const [attributeId = '', locale = '', catalog = '', channel = ''] = (key as string).split(
            ':'
          );
          problems.push({
            entity_id: entityId,
            field: attributeId === '' ? null : fieldOf(attributeId, { locale, catalog, channel }),
            code: 'invalid_value',
            message: message as string
          });
        }
        return { ...nothing, failed: true, skipped: false };
      }
    };

    while (index < payload.ids.length) {
      const chunk = payload.ids.slice(index, index + BULK_CHUNK_RECORDS);
      index += chunk.length;
      const next: Checkpoint = { index };
      await context.commitChunk(async tx => {
        const planner = await createPlanner(tx, access, workspaceId, payload.action);
        const problems: Problem[] = [];
        let changed = 0;
        let proposed = 0;
        let failed = 0;
        let unchanged = 0;
        for (const id of chunk) {
          for (const plan of await planner.plan(id)) {
            const result = await apply(tx, plan);
            problems.push(...result.problems);
            if (result.changed) changed++;
            if (result.proposed) proposed++;
            if (result.failed) failed++;
            if (result.skipped) unchanged++;
          }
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
          proposed,
          failed,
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

    await context.commitChunk(async tx => {
      await notifyFinished(tx, runId);
      const run = await tx.jobs.getRun(runId);
      if (run !== null) await notifyRunProposed(tx, run, labelOf(run));
      return { done: 0, checkpoint: { index: payload.ids.length } satisfies Checkpoint };
    });
    return null;
  },
  onFailed: run => notifyRunProposed(db, run, labelOf(run))
});

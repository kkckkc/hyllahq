import { randomUUID } from 'node:crypto';
import {
  BULK_DECIDE_JOB_TYPE,
  type BulkDecidePayload,
  bulkDecidePayloadSchema
} from '@hyllahq/api-types/bulkActionsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { recordNames } from '../bulkActions/runRecords';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { runAccess } from '../transfers/transferSupport';
import { approveRequest, rejectRequest } from './changeRequestService';

/** Requests per transaction. Small enough that a SQLite transaction stays short. */
const DECIDE_CHUNK_REQUESTS = 20;

type Checkpoint = { index: number };

/**
 * Approves or rejects what a bulk action, import or rule proposed, with the rights of the approver who
 * asked for it. Each request is decided on its own: one whose values have changed since, or would
 * be refused now, is reported and keeps waiting.
 */
export const createDecideRunJob = (db: DatabaseAdapter): JobDefinition<BulkDecidePayload> => ({
  type: BULK_DECIDE_JOB_TYPE,
  payloadSchema: bulkDecidePayloadSchema,
  handler: async context => {
    const { payload, runId } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const actor = {
      workspaceId,
      userId,
      token: payload.token_id,
      source: payload.source,
      access
    };

    let index = (context.checkpoint as Checkpoint | null)?.index;
    if (index === undefined) {
      index = 0;
      await context.commitChunk(async () => ({
        done: 0,
        total: payload.ids.length,
        checkpoint: { index: 0 } satisfies Checkpoint
      }));
    }

    while (index < payload.ids.length) {
      const chunk = payload.ids.slice(index, index + DECIDE_CHUNK_REQUESTS);
      index += chunk.length;
      const next: Checkpoint = { index };
      await context.commitChunk(async tx => {
        const problems: Omit<JobRecordErrorInput, 'record_ref'>[] = [];
        for (const id of chunk) {
          try {
            await tx.core.savepoint(async savepoint => {
              if (payload.decision === 'approve') {
                await approveRequest(
                  savepoint,
                  actor,
                  id,
                  {
                    overwrite_stale: false,
                    ...(payload.comment === null ? {} : { comment: payload.comment })
                  },
                  { jobRunId: runId }
                );
              } else {
                await rejectRequest(savepoint, actor, id, payload.comment ?? '', {
                  jobRunId: runId
                });
              }
            });
          } catch (error) {
            if (!(error instanceof ORPCError)) throw error;
            const request = await tx.changeRequests.getRequest(workspaceId, id);
            problems.push({
              record_key: null,
              entity_id: request?.entity_id ?? null,
              field: null,
              code: error.code === 'CONFLICT' ? 'changed_since' : error.code.toLowerCase(),
              message: error.message
            });
          }
        }
        const nameOf = await recordNames(
          tx,
          access,
          workspaceId,
          problems.flatMap(({ entity_id }) => (entity_id === null ? [] : [entity_id]))
        );
        return {
          done: chunk.length,
          changed: chunk.length - problems.length,
          failed: problems.length,
          errors: problems.map(problem => ({
            ...problem,
            record_ref: problem.entity_id === null ? '' : nameOf(problem.entity_id)
          })),
          checkpoint: next
        };
      });
    }

    await context.commitChunk(async tx => {
      const run = await tx.jobs.getRun(runId);
      const decided = run?.progress_changed ?? 0;
      const failed = run?.progress_failed ?? 0;
      const tell = (
        user: string,
        kind: 'change.approved' | 'change.rejected' | 'bulk.finished',
        jobRunId: string | null,
        params: NotificationParams
      ) =>
        notify(tx, {
          id: randomUUID(),
          workspace_id: workspaceId,
          user_id: user,
          kind,
          asset_id: null,
          change_request_id: null,
          view_id: null,
          job_run_id: jobRunId,
          ...notificationText(params, english),
          params,
          dedupe_key: `run.decided:${runId}`,
          read_at: null,
          created_at: new Date()
        });
      if (payload.author !== null && payload.author !== userId && decided > 0) {
        const approver = await tx.auth.getUser(userId);
        await tell(
          payload.author,
          payload.decision === 'approve' ? 'change.approved' : 'change.rejected',
          // The run is cleaned up in time, while its requests are kept
          payload.of === null ? null : ((await tx.jobs.getRun(payload.of))?.id ?? null),
          {
            type: 'run.decided',
            decision: payload.decision,
            user: approver?.display_name ?? null,
            run: payload.run_title,
            count: decided,
            comment: payload.comment
          }
        );
      }
      await tell(userId, 'bulk.finished', runId, {
        type: 'run.handled',
        label: payload.labelParts ?? payload.label,
        done: decided,
        failed
      });
      return { done: 0, checkpoint: { index: payload.ids.length } satisfies Checkpoint };
    });
    return null;
  }
});

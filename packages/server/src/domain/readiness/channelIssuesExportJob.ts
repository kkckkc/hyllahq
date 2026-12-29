import { randomUUID } from 'node:crypto';
import {
  CHANNEL_ISSUES_EXPORT_JOB_TYPE,
  channelIssuesFilterSchema
} from '@hyllahq/api-types/readinessContract';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { grantSchema } from '@hyllahq/api-types/transfersContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { resolvePreferences } from '@hyllahq/api-types/preferences';
import { labelLocalesOf } from '@hyllahq/api-types/modelLabels';
import { labellerIn } from '../locales/modelLabels';
import { english } from '../../i18n/translator';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { runAccess, storeFile } from '../transfers/transferSupport';
import { issueFilterFor } from './channelIssues';
import {
  createIssuesWriter,
  ISSUES_CONTENT_TYPE,
  issuesFileName,
  issuesHeader
} from './channelIssuesExport';
import type { IssueCursor } from './db/readinessDatabase';

/** Lines per transaction. */
export const ISSUES_EXPORT_CHUNK = 500;

export const channelIssuesPayloadSchema = z.object({
  channel: z.string(),
  filter: channelIssuesFilterSchema,
  /** What the caller could read when it was started, which an API token can limit */
  reach: z.array(grantSchema)
});
export type ChannelIssuesPayload = z.infer<typeof channelIssuesPayloadSchema>;

type Checkpoint = { fileId: string; after: IssueCursor | null; seq: number; done: number };

const encoder = new TextEncoder();

/** Writes the filtered issues of a channel to a CSV file, a part with each chunk. */
export const createChannelIssuesExportJob = (
  db: DatabaseAdapter
): JobDefinition<ChannelIssuesPayload> => ({
  type: CHANNEL_ISSUES_EXPORT_JOB_TYPE,
  payloadSchema: channelIssuesPayloadSchema,
  handler: async context => {
    const { payload } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      { reach: payload.reach, token_grant: null }
    );
    if (!authorizeSomewhere(access, 'data.view')) {
      throw new PermanentJobError('The user who started the export can no longer read the records');
    }
    const channel = await db.locales.getChannel(workspaceId, payload.channel);
    if (channel === null) throw new PermanentJobError('The channel is gone');
    const filter = await issueFilterFor(db, access, workspaceId, channel.code, payload.filter);
    const user = await db.auth.getUser(userId);
    const nameOf = await labellerIn(
      db,
      workspaceId,
      labelLocalesOf(resolvePreferences(user ?? {}))
    );
    const write = createIssuesWriter(access, workspaceId, filter, nameOf);

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      const counts = await db.readiness.countIssues(workspaceId, filter);
      await context.commitChunk(async tx => {
        const file = await storeFile(
          tx,
          {
            workspaceId,
            runId: context.runId,
            kind: 'export',
            name: issuesFileName(channel.code)
          },
          ISSUES_CONTENT_TYPE,
          encoder.encode(issuesHeader),
          userId
        );
        return {
          done: 0,
          total: counts.reduce((sum, row) => sum + row.records, 0),
          checkpoint: { fileId: file.id, after: null, seq: 1, done: 0 } satisfies Checkpoint
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
    }

    for (;;) {
      const { fileId, after, seq, done } = checkpoint;
      let finished = false;
      await context.commitChunk(async tx => {
        const rows = await tx.readiness.listIssueRecords(workspaceId, {
          ...filter,
          after: after ?? undefined,
          limit: ISSUES_EXPORT_CHUNK
        });
        const last = rows.at(-1);
        finished = last === undefined;
        if (last === undefined) return { done: 0, checkpoint };
        await tx.jobFiles.appendPart(fileId, seq + 1, encoder.encode(await write(tx, rows)));
        return {
          done: rows.length,
          changed: rows.length,
          checkpoint: {
            fileId,
            after: {
              root_id: last.root_id,
              issue_key: last.issue_key,
              entity_id: last.entity_id
            },
            seq: seq + 1,
            done: done + rows.length
          } satisfies Checkpoint
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
      if (finished) break;
    }

    const params: NotificationParams = {
      type: 'channel.issues_export_ready',
      channel: channel.label,
      count: checkpoint.done
    };
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      kind: 'channel.issues_export_ready',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: context.runId,
      release_channel: channel.code,
      ...notificationText(params, english),
      params,
      dedupe_key: `channel-issues.export:${context.runId}`,
      read_at: null,
      created_at: new Date()
    });
    return { file_id: checkpoint.fileId };
  }
});

import { randomUUID } from 'node:crypto';
import {
  AUDIT_EXPORT_JOB_TYPE,
  auditExportFormatSchema,
  auditFilterSchema
} from '@hyllahq/api-types/auditContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { storeFile } from '../transfers/transferSupport';
import { toAccess } from '../workspace/access';
import {
  createExportWriter,
  EXPORT_CONTENT_TYPES,
  exportFileName,
  exportHeader,
  toFilter
} from './auditExport';

/** Entries per transaction. */
export const AUDIT_EXPORT_CHUNK = 500;

const payloadSchema = z.object({
  format: auditExportFormatSchema,
  filter: auditFilterSchema
});
export type AuditExportPayload = z.infer<typeof payloadSchema>;

type Cursor = { created_at: string; sequence: number | null; ordinal: number | null; id: string };
type Checkpoint = { fileId: string; after: Cursor | null; seq: number; done: number };

const encoder = new TextEncoder();

/**
 * Writes the filtered log to a file, newest first, a part with each chunk. The filter ends when
 * the export was asked for, so entries made meanwhile do not move the pages.
 */
export const createAuditExportJob = (db: DatabaseAdapter): JobDefinition<AuditExportPayload> => ({
  type: AUDIT_EXPORT_JOB_TYPE,
  payloadSchema,
  handler: async context => {
    const { workspaceId, createdBy, payload } = context;
    if (workspaceId === null || createdBy === null) {
      throw new PermanentJobError('An export needs a workspace and a user');
    }
    const user = await db.auth.getUser(createdBy);
    const grants = await db.workspaces.listUserGrants(createdBy, workspaceId);
    if (!user?.is_active || !authorize(toAccess(user, grants), 'audit.view')) {
      throw new PermanentJobError('The user who started the export can no longer read the log');
    }
    const write = createExportWriter(payload.format);

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      const { total } = await db.audit.listEntries(
        toFilter(workspaceId, payload.filter, { limit: 1 })
      );
      await context.commitChunk(async tx => {
        const file = await storeFile(
          tx,
          {
            workspaceId,
            runId: context.runId,
            kind: 'export',
            name: exportFileName(payload.format)
          },
          EXPORT_CONTENT_TYPES[payload.format],
          encoder.encode(exportHeader(payload.format)),
          createdBy
        );
        return {
          done: 0,
          total,
          checkpoint: {
            fileId: file.id,
            after: null,
            // An empty header, as of JSON lines, stores no part
            seq: exportHeader(payload.format) === '' ? 0 : 1,
            done: 0
          } satisfies Checkpoint
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
    }

    for (;;) {
      const { fileId, after, seq, done } = checkpoint;
      let finished = false;
      await context.commitChunk(async tx => {
        const { items } = await tx.audit.listEntries(
          toFilter(workspaceId, payload.filter, {
            limit: AUDIT_EXPORT_CHUNK,
            after: after === null ? undefined : { ...after, created_at: new Date(after.created_at) }
          })
        );
        finished = items.length === 0;
        const last = items.at(-1);
        if (!last) return { done: 0, checkpoint };
        await tx.jobFiles.appendPart(fileId, seq + 1, encoder.encode(await write(tx, items)));
        return {
          done: items.length,
          changed: items.length,
          checkpoint: {
            fileId,
            after: {
              created_at: last.created_at.toISOString(),
              sequence: last.sequence,
              ordinal: last.ordinal,
              id: last.id
            },
            seq: seq + 1,
            done: done + items.length
          } satisfies Checkpoint
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
      if (finished) break;
    }

    const params: NotificationParams = { type: 'audit.export_ready', count: checkpoint.done };
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: createdBy,
      kind: 'audit.export_ready',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: context.runId,
      ...notificationText(params, english),
      params,
      dedupe_key: `audit.export:${context.runId}`,
      read_at: null,
      created_at: new Date()
    });
    return { file_id: checkpoint.fileId };
  }
});

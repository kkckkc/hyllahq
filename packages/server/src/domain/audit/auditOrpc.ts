import {
  AUDIT_DIRECT_EXPORT_LIMIT,
  AUDIT_EXPORT_JOB_TYPE,
  type AuditExport,
  type AuditExportFormat,
  auditContract
} from '@hyllahq/api-types/auditContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import { readFileBytes } from '../transfers/transferSupport';
import {
  createExportWriter,
  EXPORT_CONTENT_TYPES,
  exportFileName,
  exportHeader,
  toEntry,
  toFilter
} from './auditExport';
import { createAuditExportJob } from './auditExportJob';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(auditContract).$context<Context>().use(enforceAccess);

const toExport = async (db: DatabaseAdapter, run: JobRunDb): Promise<AuditExport> => {
  const file = await db.jobFiles.getRunFile(run.id, 'export');
  return {
    id: run.id,
    status: run.status,
    done: run.progress_done,
    total: run.progress_total,
    // Until the run succeeds the file is only part of the log
    file: run.status === 'succeeded' && file ? { name: file.name, size: file.size } : null
  };
};

/** An export the caller started; others, and runs of other kinds, are not found. */
const requireExport = async (context: Context, workspace: string, id: string) => {
  await requireWorkspace(context.db, workspace);
  const run = await context.db.jobs.getRun(id);
  if (
    run === null ||
    run.job_type !== AUDIT_EXPORT_JOB_TYPE ||
    run.workspace_id !== workspace ||
    run.created_by !== context.event.context.user.id
  ) {
    throw new ORPCError('NOT_FOUND', { message: 'Export not found' });
  }
  return run;
};

const createRouter = (db: DatabaseAdapter, retentionDays: number | undefined) => {
  const exportJob = createAuditExportJob(db);

  return base.router({
    audit: {
      list: base.audit.list.handler(async ({ context, input }) => {
        await requireWorkspace(context.db, input.workspace);
        const { items, total } = await context.db.audit.listEntries(
          toFilter(input.workspace, input, { limit: input.limit, offset: input.offset })
        );
        return { items: items.map(toEntry), total, retention_days: retentionDays ?? null };
      }),
      exportNow: base.audit.exportNow.handler(async ({ context, input }) => {
        await requireWorkspace(context.db, input.workspace);
        const format: AuditExportFormat = input.format;
        const { items, total } = await context.db.audit.listEntries(
          toFilter(input.workspace, input, { limit: AUDIT_DIRECT_EXPORT_LIMIT })
        );
        if (total > AUDIT_DIRECT_EXPORT_LIMIT) {
          throw new ORPCError('BAD_REQUEST', {
            message: `The log has more than ${AUDIT_DIRECT_EXPORT_LIMIT} entries; start an export job`
          });
        }
        const text = exportHeader(format) + (await createExportWriter(format)(context.db, items));
        return new File([text], exportFileName(format), { type: EXPORT_CONTENT_TYPES[format] });
      }),
      exports: {
        create: base.audit.exports.create.handler(async ({ context, input }) => {
          await requireWorkspace(context.db, input.workspace);
          const { workspace, format, ...filter } = input;
          const now = new Date().toISOString();
          const to = filter.to !== undefined && filter.to < now ? filter.to : now;
          const run = await enqueueJob(
            context.db,
            exportJob,
            { format, filter: { ...filter, to } },
            { workspaceId: workspace, createdBy: context.event.context.user.id }
          );
          return toExport(context.db, run);
        }),
        get: base.audit.exports.get.handler(async ({ context, input }) =>
          toExport(context.db, await requireExport(context, input.workspace, input.id))
        ),
        download: base.audit.exports.download.handler(async ({ context, input }) => {
          const run = await requireExport(context, input.workspace, input.id);
          const file = found(
            run.status === 'succeeded'
              ? await context.db.jobFiles.getRunFile(run.id, 'export')
              : null,
            'The export has no file'
          );
          return new File([await readFileBytes(context.db, file.id)], file.name, {
            type: file.content_type
          });
        })
      }
    }
  });
};

export const createAuditHandler = (db: DatabaseAdapter, retentionDays?: number) =>
  createOrpcHandler(createRouter(db, retentionDays), event => ({
    db,
    event: event as AuthenticatedEvent
  }));

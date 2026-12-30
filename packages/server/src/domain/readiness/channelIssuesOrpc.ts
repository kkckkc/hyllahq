import { modelLabeller } from '../locales/modelLabels';
import {
  CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT,
  CHANNEL_ISSUES_EXPORT_JOB_TYPE,
  type ChannelIssuesExport,
  readinessContract
} from '@hyllahq/api-types/readinessContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import { coversRun, reachAtStart, requiredReach } from '../transfers/runAuthority';
import { readFileBytes } from '../transfers/transferSupport';
import { describeGroups, describeIssues, issueFilterFor } from './channelIssues';
import {
  createIssuesWriter,
  ISSUES_CONTENT_TYPE,
  issuesFileName,
  issuesHeader
} from './channelIssuesExport';
import { channelIssuesPayloadSchema, createChannelIssuesExportJob } from './channelIssuesExportJob';
import type { IssueCountRow } from './db/readinessDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement({ channelIssues: readinessContract.channelIssues })
  .$context<Context>()
  .use(enforceAccess);

const accessOf = (context: Context) => context.event.context.access!;

const requireChannel = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.locales.getChannel(workspace, code), 'Channel not found');
};

const toExport = async (db: DatabaseAdapter, run: JobRunDb): Promise<ChannelIssuesExport> => {
  const file = await db.jobFiles.getRunFile(run.id, 'export');
  return {
    id: run.id,
    status: run.status,
    done: run.progress_done,
    total: run.progress_total,
    // Until the run succeeds the file is only part of the report
    file: run.status === 'succeeded' && file ? { name: file.name, size: file.size } : null
  };
};

/**
 * An export of the channel that the caller started, and may still read all of: others are not
 * found, nor what was started with more access than, say, the API token that asks for it has.
 */
const requireExport = async (
  context: Context,
  { workspace, channel, id }: { workspace: string; channel: string; id: string }
) => {
  await requireWorkspace(context.db, workspace);
  const run = await context.db.jobs.getRun(id);
  const payload =
    run?.job_type === CHANNEL_ISSUES_EXPORT_JOB_TYPE &&
    run.workspace_id === workspace &&
    run.created_by === context.event.context.user.id
      ? channelIssuesPayloadSchema.safeParse(run.payload).data
      : undefined;
  if (
    !run ||
    payload?.channel !== channel ||
    !coversRun(accessOf(context), requiredReach(payload), 'data.view')
  ) {
    throw new ORPCError('NOT_FOUND', { message: 'Export not found' });
  }
  return run;
};

const sumOf = (rows: readonly IssueCountRow[]) => rows.reduce((sum, row) => sum + row.issues, 0);

const createRouter = (db: DatabaseAdapter) => {
  const exportJob = createChannelIssuesExportJob(db);

  return base.router({
    channelIssues: {
      list: base.channelIssues.list.handler(async ({ context, input }) => {
        const { workspace, severity, code, locale, attribute_id, limit, offset } = input;
        const channel = await requireChannel(context.db, workspace, input.channel);
        const access = accessOf(context);
        const filter = await issueFilterFor(context.db, access, workspace, channel.code, {
          severity,
          code,
          locale,
          attribute_id
        });
        const [rows, counts, pending] = await Promise.all([
          context.db.readiness.listIssues(workspace, { ...filter, limit, offset }),
          // Of every severity and kind, as each choice tells how many there are of the others
          context.db.readiness.countIssues(workspace, {
            ...filter,
            severity: undefined,
            code: undefined
          }),
          context.db.readiness.countStale(workspace)
        ]);
        const ofCode = counts.filter(row => code === undefined || row.code === code);
        const ofSeverity = counts.filter(
          row => severity === undefined || row.severity === severity
        );
        const asked = ofCode.filter(row => ofSeverity.includes(row));
        return {
          items: await describeIssues(context.db, access, workspace, rows, filter),
          total: sumOf(asked),
          counts: {
            blocking: sumOf(ofCode.filter(row => row.severity === 'blocking')),
            warning: sumOf(ofCode.filter(row => row.severity === 'warning')),
            codes: [...Map.groupBy(ofSeverity, row => row.code)].map(([kind, own]) => ({
              code: kind,
              count: sumOf(own)
            }))
          },
          lines: asked.reduce((sum, row) => sum + row.records, 0),
          pending
        };
      }),

      groups: base.channelIssues.groups.handler(async ({ context, input }) => {
        const { workspace, limit, offset } = input;
        const channel = await requireChannel(context.db, workspace, input.channel);
        const access = accessOf(context);
        const filter = await issueFilterFor(context.db, access, workspace, channel.code, input);
        const rows = await context.db.readiness.listIssueGroups(workspace, {
          ...filter,
          limit,
          offset
        });
        return {
          items: await describeGroups(context.db, access, workspace, rows, filter),
          total: rows[0]?.total ?? 0
        };
      }),

      exportNow: base.channelIssues.exportNow.handler(async ({ context, input }) => {
        const channel = await requireChannel(context.db, input.workspace, input.channel);
        const access = accessOf(context);
        const filter = await issueFilterFor(
          context.db,
          access,
          input.workspace,
          channel.code,
          input
        );
        const rows = await context.db.readiness.listIssueRecords(input.workspace, {
          ...filter,
          limit: CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT + 1
        });
        if (rows.length > CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT) {
          throw new ORPCError('BAD_REQUEST', {
            message: `The report has more than ${CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT} lines; start an export job`
          });
        }
        const write = createIssuesWriter(
          access,
          input.workspace,
          filter,
          await modelLabeller(context.db, input.workspace, context.event)
        );
        return new File(
          [issuesHeader + (await write(context.db, rows))],
          issuesFileName(channel.code),
          { type: ISSUES_CONTENT_TYPE }
        );
      }),

      exports: {
        create: base.channelIssues.exports.create.handler(async ({ context, input }) => {
          const { workspace, channel, ...filter } = input;
          await requireChannel(context.db, workspace, channel);
          const run = await enqueueJob(
            context.db,
            exportJob,
            { channel, filter, reach: reachAtStart(accessOf(context), 'export') },
            { workspaceId: workspace, createdBy: context.event.context.user.id }
          );
          return toExport(context.db, run);
        }),
        get: base.channelIssues.exports.get.handler(async ({ context, input }) =>
          toExport(context.db, await requireExport(context, input))
        ),
        download: base.channelIssues.exports.download.handler(async ({ context, input }) => {
          const run = await requireExport(context, input);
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

export const createChannelIssuesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(createRouter(db), event => ({
    db,
    event: event as AuthenticatedEvent
  }));

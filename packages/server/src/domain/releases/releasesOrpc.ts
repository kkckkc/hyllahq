import { randomUUID } from 'node:crypto';
import { type Release, releasesContract } from '@hyllahq/api-types/releasesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found } from '../../utils/orpcHelpers';
import { enqueueJob } from '../jobs/enqueueJob';
import type { ReleaseSummary } from './db/releasesDatabase';
import { requireReleaseAccess } from './releaseAccess';
import { releaseJobType, releaseLocaleMatches } from './releaseJob';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(releasesContract).$context<Context>().use(enforceAccess);

const statusOf = (row: ReleaseSummary): Release['status'] => {
  if (row.captured_at !== null) return 'ready';
  if (row.job_status === 'running') return 'capturing';
  if (row.job_status === 'queued' || row.job_status === 'cancelled') return row.job_status;
  return 'failed';
};

const toApi = (row: ReleaseSummary): Release => {
  const status = statusOf(row);
  return {
    id: row.id,
    channel: row.channel_code,
    name: row.name,
    locale: row.locale,
    status,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    captured_at: row.captured_at?.toISOString() ?? null,
    selected_products: row.selected_products,
    excluded_products: row.excluded_products,
    records: row.records,
    error: status === 'failed' ? (row.job_error ?? 'Release capture failed') : null
  };
};

const router = base.router({
  releases: {
    create: base.releases.create.handler(async ({ input, context }) => {
      const { workspace, channel, name, locale, selection } = input;
      const { db, event } = context;
      requireReleaseAccess(event.context.access!);
      const current = found(await db.locales.getChannel(workspace, channel), 'Channel not found');
      if (!releaseLocaleMatches(current.locale_codes, locale)) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The locale is not one of the channel locales'
        });
      }
      const id = randomUUID();
      const createdBy = event.context.user.id;
      const createdAt = new Date();
      return db.core.transaction(async tx => {
        const job = await enqueueJob(
          tx,
          releaseJobType,
          { release_id: id },
          {
            workspaceId: workspace,
            createdBy,
            now: createdAt
          }
        );
        await tx.releases.create({
          id,
          workspace_id: workspace,
          channel_code: channel,
          locale,
          name,
          selection,
          created_by: createdBy,
          token_id: tokenIdOf(event),
          created_at: createdAt,
          job_run_id: job.id
        });
        return toApi(
          found(await tx.releases.getSummary(workspace, channel, id), 'Release not found')
        );
      });
    }),
    list: base.releases.list.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      const { workspace, channel, status, ...filter } = input;
      found(await context.db.locales.getChannel(workspace, channel), 'Channel not found');
      return (
        await context.db.releases.list(workspace, channel, { ...filter, ready: status === 'ready' })
      ).map(toApi);
    }),
    get: base.releases.get.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      return toApi(
        found(
          await context.db.releases.getSummary(input.workspace, input.channel, input.id),
          'Release not found'
        )
      );
    })
  }
});

export const createReleasesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

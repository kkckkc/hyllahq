import { randomUUID } from 'node:crypto';
import {
  type PublicationOptions,
  type Release,
  releasesContract
} from '@hyllahq/api-types/releasesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { enqueueJob } from '../jobs/enqueueJob';
import type { PublicationData, PublicationUpdate, ReleaseSummary } from './db/releasesDatabase';
import { mayApproveRelease, requireReleaseAccess } from './releaseAccess';
import { comparePublication, publicationOf } from './publicationPlan';
import { publicationTime, queuePublication } from './publicationJob';
import type { ExportedEntity } from '../variants/flattenExport';
import { readTitles } from '../variants/variantTree';
import { releaseJobType, releaseLocaleMatches } from './releaseJob';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(releasesContract).$context<Context>().use(enforceAccess);

const statusOf = (row: ReleaseSummary): Release['status'] => {
  const plan = publicationOf(row);
  if (plan?.state === 'cancelled') return 'cancelled';
  if (row.captured_at !== null) return 'ready';
  if (plan !== null)
    return plan.state === 'failed' || plan.state === 'blocked' ? 'failed' : 'queued';
  if (row.job_status === 'running') return 'capturing';
  if (row.job_status === 'queued' || row.job_status === 'cancelled') return row.job_status;
  return 'failed';
};

const toApi = (row: ReleaseSummary): Release => {
  const status = statusOf(row);
  const plan = publicationOf(row);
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
    error: status === 'failed' ? (plan?.error ?? row.job_error ?? 'Release capture failed') : null,
    ...(plan === null
      ? {}
      : {
          publication: {
            state: plan.state,
            entity_type_id: plan.entity_type_id,
            revision: row.publication_revision,
            options: plan.options,
            targets: plan.targets.map(
              ({ id, name, destination, format, records, status, run_id }) => ({
                id,
                name,
                destination,
                format,
                records,
                status,
                run_id
              })
            ),
            approval_role: plan.approval_role,
            approval_label: plan.approval_label,
            approved_by: plan.approved_by,
            approved_name: plan.approved_name,
            approved_at: plan.approved_at,
            published_at: row.published_at?.toISOString() ?? null,
            previous_release_id: plan.previous_release_id,
            pending_reviews: plan.pending_reviews,
            error: plan.error
          }
        })
  };
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });
const conflict = () =>
  new ORPCError('CONFLICT', { message: 'The release changed. Refresh and try again.' });

const validateSchedule = (options: PublicationOptions) => {
  if (options.timing.mode === 'scheduled' && Date.parse(options.timing.at) <= Date.now()) {
    throw badRequest('Choose a future publication time');
  }
};

const change = (
  context: Context,
  input: { workspace: string; channel: string; id: string; revision: number },
  apply: (
    plan: PublicationData,
    row: ReleaseSummary,
    tx: DatabaseAdapter
  ) => PublicationUpdate | Promise<PublicationUpdate>
) => {
  requireReleaseAccess(context.event.context.access!);
  const { workspace, channel, id, revision } = input;
  return context.db.core.transaction(async tx => {
    const row = found(await tx.releases.getSummary(workspace, channel, id), 'Release not found');
    const plan = found(publicationOf(row), 'Release plan not found');
    if (row.publication_revision !== revision) throw conflict();
    const update = await apply(plan, row, tx);
    if (!(await tx.releases.updatePublication(workspace, id, revision, update))) throw conflict();
    if (update.due !== null) {
      await queuePublication(tx, workspace, { channel, id, revision: revision + 1 }, update.due);
    }
    return toApi(found(await tx.releases.getSummary(workspace, channel, id), 'Release not found'));
  });
};

const router = base.router({
  releases: {
    create: base.releases.create.handler(async ({ input, context }) => {
      const { workspace, channel, name, locale, selection, publication } = input;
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
        if (publication) validateSchedule(publication);
        const job = publication
          ? null
          : await enqueueJob(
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
          job_run_id: job?.id ?? null
        });
        if (publication) {
          await tx.releases.updatePublication(workspace, id, 0, {
            data: {
              options: publication,
              entity_type_id: selection.entity_type_id,
              state: 'checking',
              targets: [],
              issues: [],
              fingerprint: null,
              product_ids: [],
              approval_role: null,
              approval_label: null,
              approved_by: null,
              approved_name: null,
              approved_at: null,
              previous_release_id: null,
              pending_reviews: 0,
              error: null
            },
            due: createdAt
          });
          await queuePublication(tx, workspace, { channel, id, revision: 1 }, createdAt);
        }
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
    check: base.releases.check.handler(({ input, context }) =>
      change(context, input, (plan, row) => {
        if (row.created_by !== context.event.context.user.id) throw new ORPCError('FORBIDDEN');
        if (
          row.captured_at !== null ||
          !['checked', 'blocked', 'failed', 'waiting_reviews'].includes(plan.state)
        ) {
          throw conflict();
        }
        validateSchedule(input.options);
        return {
          data: { ...plan, options: input.options, state: 'checking', error: null },
          due: new Date()
        };
      })
    ),
    issues: base.releases.issues.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      const row = found(
        await context.db.releases.getSummary(input.workspace, input.channel, input.id),
        'Release not found'
      );
      const { issues } = found(publicationOf(row), 'Release plan not found');
      const page = issues.slice(input.offset, input.offset + input.limit);
      const ids = [...new Set(page.flatMap(issue => [issue.product_id, issue.entity_id]))];
      return {
        revision: row.publication_revision,
        total: issues.length,
        issues: page,
        titles: Object.fromEntries(
          ids.length === 0 ? [] : await readTitles(context.db, input.workspace, ids)
        )
      };
    }),
    confirm: base.releases.confirm.handler(({ input, context }) =>
      change(context, input, (plan, row) => {
        if (row.created_by !== context.event.context.user.id) throw new ORPCError('FORBIDDEN');
        if (plan.state !== 'checked') throw conflict();
        if (
          !plan.targets.some(target => target.records > 0) &&
          plan.options.timing.mode !== 'after_reviews'
        ) {
          throw badRequest('No products can be sent');
        }
        validateSchedule(plan.options);
        const state =
          plan.options.timing.mode === 'after_reviews' ? 'waiting_reviews' : 'confirming';
        return { data: { ...plan, state }, due: new Date() };
      })
    ),
    approve: base.releases.approve.handler(({ input, context }) =>
      change(context, input, async (plan, row, tx) => {
        if (plan.state !== 'waiting_approval' || plan.approval_role === null) throw conflict();
        const user = context.event.context.user.id;
        if (
          user === row.created_by ||
          !(await mayApproveRelease(tx, input.workspace, user, plan.approval_role))
        ) {
          throw new ORPCError('FORBIDDEN', {
            message: 'A different member with the designated role must sign off'
          });
        }
        return {
          data: {
            ...plan,
            state: 'scheduled',
            approved_by: user,
            approved_name:
              context.event.context.user.display_name ?? context.event.context.user.username,
            approved_at: new Date().toISOString()
          },
          due: publicationTime(plan)
        };
      })
    ),
    cancel: base.releases.cancel.handler(({ input, context }) =>
      change(context, input, plan => {
        if (
          plan.targets.some(target => target.run_id !== null) ||
          ['published', 'partial', 'cancelled'].includes(plan.state)
        ) {
          throw conflict();
        }
        return { data: { ...plan, state: 'cancelled' }, due: null };
      })
    ),
    compare: base.releases.compare.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      const { workspace, channel, id, offset, limit } = input;
      const row = found(
        await context.db.releases.getSummary(workspace, channel, id),
        'Release not found'
      );
      const baseline = publicationOf(row)?.previous_release_id ?? null;
      const current = await context.db.releases.readSnapshot(workspace, channel, row.locale, id);
      if (current === null) throw badRequest('The release has no snapshot yet');
      const previous =
        baseline === null
          ? null
          : await context.db.releases.readSnapshot(workspace, channel, row.locale, baseline);
      const rows = comparePublication(
        JSON.parse(current) as ExportedEntity[],
        previous === null ? [] : (JSON.parse(previous) as ExportedEntity[])
      );
      return {
        previous_release_id: baseline,
        total: rows.length,
        rows: rows.slice(offset, offset + limit)
      };
    }),
    policy: {
      get: base.releases.policy.get.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        return context.db.releases.getPolicy(input.workspace);
      }),
      set: base.releases.policy.set.handler(async ({ input, context }) => {
        const { workspace, policy } = input;
        await requireWorkspace(context.db, workspace);
        if (policy !== null) {
          const role = await context.db.workspaces.getRole(workspace, policy.role_id);
          if (
            !role?.capabilities.includes('data.approve') ||
            !role.capabilities.includes('data.view')
          ) {
            throw badRequest('Choose a role that can view records and approve changes');
          }
        }
        await context.db.releases.setPolicy(workspace, policy);
        return policy;
      })
    },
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

import { randomUUID } from 'node:crypto';
import {
  type PublicationOptions,
  type Release,
  releasesContract
} from '@hyllahq/api-types/releasesContract';
import { inBothForms } from '@hyllahq/api-types/recordFilterConversion';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { releaseTargetsProblem } from '../deliveries/deliveryFollows';
import { enqueueJob } from '../jobs/enqueueJob';
import type { PublicationData, PublicationUpdate, ReleaseSummary } from './db/releasesDatabase';
import { mayApproveRelease, requireReleaseAccess } from './releaseAccess';
import {
  criteriaSearch,
  currentCriteria,
  followedView,
  ReleaseCriteriaError
} from './releaseCriteria';
import { fingerprint } from './fingerprint';
import { comparePublication, policyApplies, publicationOf } from './publicationPlan';
import { buildRollback, restoredVersions, rollbackReport } from './rollbackPlan';
import { TARGET_CHANGED } from './staleReleases';
import { publicationTime, queuePublication } from './publicationJob';
import { requireCriteria } from './requireCriteria';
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
    published_at: row.published_at?.toISOString() ?? null,
    ...(row.rollback_source_id !== null && plan?.rollback
      ? { rollback: { source_id: row.rollback_source_id, reason: plan.rollback.reason } }
      : {}),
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
              ({
                version: _version,
                entity_ids: _entities,
                rejections: _rejections,
                held_run: _run,
                rollback: _rollback,
                ...target
              }) => target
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

const rollbackSource = async (
  tx: DatabaseAdapter,
  workspace: string,
  channel: string,
  id: string
) => {
  const row = found(await tx.releases.getSummary(workspace, channel, id), 'Release not found');
  const plan = publicationOf(row);
  if (
    row.rollback_source_id !== null ||
    row.published_at === null ||
    (plan !== null &&
      (!['published', 'partial'].includes(plan.state) || plan.options.action === 'remove'))
  ) {
    throw badRequest('Choose a published release');
  }
  return row;
};

const validateSchedule = (options: PublicationOptions) => {
  if (options.timing.mode === 'scheduled' && Date.parse(options.timing.at) <= Date.now()) {
    throw badRequest('Choose a future publication time');
  }
};

const requireTargets = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string,
  { targets }: PublicationOptions
) => {
  const problem = await releaseTargetsProblem(db, workspace, channel, targets);
  if (problem !== null) throw badRequest(problem);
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
      if (selection.ids === undefined) {
        await requireCriteria(db, event, { workspace, channel, locale, selection });
      }
      const id = randomUUID();
      const createdBy = event.context.user.id;
      const createdAt = new Date();
      return db.core.transaction(async tx => {
        if (publication) {
          validateSchedule(publication);
          await requireTargets(tx, workspace, channel, publication);
        }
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
    previewCriteria: base.releases.previewCriteria.handler(async ({ input, context }) => {
      const access = context.event.context.access!;
      requireReleaseAccess(access);
      const { workspace, channel, locale, selection } = input;
      if (selection.ids !== undefined) throw badRequest('Give a filter or a saved view');
      const { asked, record_filter } = await requireCriteria(context.db, context.event, {
        workspace,
        channel,
        locale,
        selection
      });
      const { total } = await context.db.entities.searchEntities(workspace, {
        ...(await criteriaSearch(context.db, access, asked, record_filter)),
        limit: 1,
        offset: 0
      });
      return { total, ...inBothForms({ record_filter }) };
    }),
    criteria: base.releases.criteria.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      const { db } = context;
      const { workspace, channel, id, offset, limit } = input;
      const row = found(await db.releases.getSummary(workspace, channel, id), 'Release not found');
      const made = found(
        await db.releases.getCriteria(workspace, channel, id),
        'Release not found'
      );
      const { selection, resolved } = made;
      const { entity_type_id } = selection;
      if (selection.ids !== undefined) {
        const ids = selection.ids.slice(offset, offset + limit);
        return {
          kind: 'selection' as const,
          entity_type_id,
          total: selection.ids.length,
          ids,
          titles: Object.fromEntries(ids.length === 0 ? [] : await readTitles(db, workspace, ids))
        };
      }
      const asked = { ...made, workspace_id: workspace, locale: row.locale };
      const view = await followedView(db, asked);
      const at = found(await db.locales.getChannel(workspace, channel), 'Channel not found');
      // A release captured before criteria were kept used its filter as given
      const record_filter =
        resolved?.record_filter ??
        (row.captured_at !== null && selection.record_filter !== undefined
          ? selection.record_filter
          : await currentCriteria(db, asked, at)
              .then(current => current.record_filter)
              .catch(error => {
                if (error instanceof ReleaseCriteriaError) return selection.record_filter ?? null;
                throw error;
              }));
      const plan = publicationOf(row);
      return {
        kind: 'search' as const,
        entity_type_id,
        ...(record_filter === null
          ? { record_filter, filter: null }
          : inBothForms({ record_filter })),
        ready:
          plan !== null ||
          selection.ready ||
          (record_filter?.conditions.some(one => one.field === 'readiness') ?? false),
        view:
          selection.view_id === undefined
            ? null
            : { id: selection.view_id, name: resolved?.view_name ?? view?.name ?? null },
        frozen: row.captured_at !== null || plan?.state === 'waiting_reviews',
        counts:
          resolved === null
            ? null
            : {
                matched: resolved.matched,
                ineligible: resolved.ineligible,
                not_ready: resolved.not_ready
              }
      };
    }),
    check: base.releases.check.handler(({ input, context }) =>
      change(context, input, async (plan, row, tx) => {
        if (row.created_by !== context.event.context.user.id) throw new ORPCError('FORBIDDEN');
        if (
          row.captured_at !== null ||
          !['checked', 'blocked', 'failed', 'waiting_reviews'].includes(plan.state)
        ) {
          throw conflict();
        }
        validateSchedule(input.options);
        const { workspace, channel, selection } = input;
        await requireTargets(tx, workspace, channel, input.options);
        if (selection !== undefined) {
          if (selection.entity_type_id !== plan.entity_type_id) {
            throw badRequest('A release keeps its record type; make another one');
          }
          if (selection.ids === undefined) {
            await requireCriteria(tx, context.event, {
              workspace,
              channel,
              locale: row.locale,
              selection
            });
          }
        }
        return {
          data: { ...plan, options: input.options, state: 'checking', error: null },
          due: new Date(),
          selection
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
        if (plan.error === TARGET_CHANGED) throw badRequest('Check the release again first');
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
    rollback: {
      preview: base.releases.rollback.preview.handler(({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, id, selection, offset, limit } = input;
        return context.db.core.readSnapshot(async tx => {
          const source = await rollbackSource(tx, workspace, channel, id);
          const plan = await buildRollback(tx, workspace, source, selection);
          return rollbackReport(tx, workspace, plan.targets, plan.rows, plan.digest, offset, limit);
        });
      }),
      create: base.releases.rollback.create.handler(({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, id, selection, request_key, reason } = input;
        const user = context.event.context.user.id;
        return context.db.core.transaction(async tx => {
          const source = await rollbackSource(tx, workspace, channel, id);
          const creation = {
            source_id: id,
            user_id: user,
            request_key,
            release_id: randomUUID(),
            fingerprint: fingerprint([input.fingerprint, selection, reason])
          };
          if (!(await tx.releases.reserveRollback(creation))) {
            const prior = found(
              await tx.releases.getRollbackRequest(creation),
              'Rollback request not found'
            );
            if (prior.fingerprint !== creation.fingerprint) throw conflict();
            return toApi(
              found(
                await tx.releases.getSummary(workspace, channel, prior.release_id),
                'Release not found'
              )
            );
          }
          const plan = await buildRollback(tx, workspace, source, selection, true);
          if (plan.digest !== input.fingerprint) throw conflict();
          const targets = plan.targets.filter(target => target.records > 0);
          if (targets.length === 0 || plan.rows.some(row => row.blocker !== null)) {
            throw badRequest('Choose rollback operations without blockers');
          }
          const productIds = [
            ...new Set(plan.rows.flatMap(row => (row.product_id === null ? [] : [row.product_id])))
          ];
          const selectionType = found(
            await tx.releases.getEntityType(workspace, id),
            'Release selection not found'
          );
          const approval =
            plan.policy !== null && policyApplies(plan.policy, productIds.length)
              ? plan.policy.role_id
              : null;
          const approvalLabel =
            approval === null
              ? null
              : ((await tx.workspaces.getRole(workspace, approval))?.label ?? null);
          const now = new Date();
          await tx.releases.create({
            id: creation.release_id,
            workspace_id: workspace,
            channel_code: channel,
            locale: source.locale,
            name: source.name,
            created_by: user,
            token_id: tokenIdOf(context.event),
            created_at: now,
            job_run_id: null,
            selection: { entity_type_id: selectionType, ids: productIds },
            rollback_source_id: id
          });
          const data: PublicationData = {
            options: {
              timing: { mode: 'now' },
              targets: targets.map(target => target.id),
              exclusions: [],
              action: 'send',
              send: 'everything',
              first_release: 'selection'
            },
            entity_type_id: selectionType,
            state: approval === null ? 'scheduled' : 'waiting_approval',
            targets,
            issues: [],
            fingerprint: plan.digest,
            product_ids: productIds,
            approval_role: approval,
            approval_label: approvalLabel,
            approved_by: null,
            approved_name: null,
            approved_at: null,
            previous_release_id: id,
            pending_reviews: 0,
            error: null,
            rollback: { reason }
          };
          await tx.releases.updatePublication(workspace, creation.release_id, 0, {
            data,
            due: approval === null ? now : null,
            capture: {
              captured_at: now,
              selected_products: productIds.length,
              excluded_products: 0,
              records: targets.reduce((total, target) => total + target.records, 0),
              snapshot: null,
              versions: await restoredVersions(tx, plan.restored)
            }
          });
          if (approval === null) {
            await queuePublication(
              tx,
              workspace,
              { channel, id: creation.release_id, revision: 1 },
              now
            );
          }
          return toApi(
            found(
              await tx.releases.getSummary(workspace, channel, creation.release_id),
              'Release not found'
            )
          );
        });
      }),
      details: base.releases.rollback.details.handler(async ({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, id, offset, limit } = input;
        const row = found(
          await context.db.releases.getSummary(workspace, channel, id),
          'Release not found'
        );
        const plan = publicationOf(row);
        if (!plan?.rollback) throw new ORPCError('NOT_FOUND', { message: 'Rollback not found' });
        const rows = plan.targets.flatMap(target =>
          (target.rollback?.operations ?? []).map(operation => ({
            target_id: target.id,
            product_id: operation.product_id,
            operation,
            blocker: null
          }))
        );
        return rollbackReport(
          context.db,
          workspace,
          plan.targets,
          rows,
          plan.fingerprint ?? '',
          offset,
          limit
        );
      }),
      watch: base.releases.rollback.watch.handler(async ({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel } = input;
        found(await context.db.locales.getChannel(workspace, channel), 'Channel not found');
        const watchers = await context.db.releases.watchers(workspace, channel);
        return { watching: watchers.includes(context.event.context.user.id) };
      }),
      setWatch: base.releases.rollback.setWatch.handler(async ({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, watching } = input;
        await context.db.core.transaction(async tx => {
          found(await tx.locales.getChannel(workspace, channel), 'Channel not found');
          await tx.releases.setWatch(workspace, channel, context.event.context.user.id, watching);
        });
        return { watching };
      })
    },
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

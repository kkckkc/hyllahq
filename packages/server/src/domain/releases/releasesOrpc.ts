import { randomUUID } from 'node:crypto';
import { type PublicationOptions, releasesContract } from '@hyllahq/api-types/releasesContract';
import { inBothForms } from '@hyllahq/api-types/recordFilterConversion';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { releaseTargetsProblem } from '../deliveries/deliveryFollows';
import { enqueueJob } from '../jobs/enqueueJob';
import type { ExportedEntity } from '../variants/flattenExport';
import { readTitles } from '../variants/variantTree';
import type { PublicationData, ReleaseSummary } from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { comparePublication, policyApplies, publicationOf } from './publicationPlan';
import { requireReleaseAccess } from './releaseAccess';
import { criteriaOf, toApi } from './releaseApi';
import {
  approveRelease,
  badRequest,
  cancelRelease,
  changeRelease,
  checkRelease,
  type Command,
  confirmRelease,
  conflict,
  validateSchedule
} from './releaseCommands';
import { criteriaSearch } from './releaseCriteria';
import { releaseJobType, releaseLocaleMatches } from './releaseJob';
import { newPlan, saveRelease } from './releaseStore';
import { requireCriteria } from './requireCriteria';
import { buildRollback, restoredVersions, rollbackReport } from './rollbackPlan';

type ReleaseInput = { workspace: string; channel: string; id: string; revision: number };
type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(releasesContract).$context<Context>().use(enforceAccess);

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

const requireTargets = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string,
  { targets }: PublicationOptions
) => {
  const problem = await releaseTargetsProblem(db, workspace, channel, targets);
  if (problem !== null) throw badRequest(problem);
};

/** Changes a release by its only channel. One for several channels is changed as a whole. */
const change = async (
  { db, event }: Context,
  { workspace, channel, id, revision }: ReleaseInput,
  command: Command
) => {
  requireReleaseAccess(event.context.access!);
  const row = found(await db.releases.getSummary(workspace, channel, id), 'Release not found');
  if (row.release_parts > 1) {
    throw new ORPCError('CONFLICT', {
      message: `This is one channel of a release for several. Use /workspaces/${workspace}/releases/${row.release_id}`
    });
  }
  await changeRelease(db, { workspace, id: row.release_id, revision }, command);
  return toApi(found(await db.releases.getSummary(workspace, channel, id), 'Release not found'));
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
        const releaseId = randomUUID();
        await tx.releases.createRelease({
          id: releaseId,
          workspace_id: workspace,
          name,
          selection,
          created_by: createdBy,
          token_id: tokenIdOf(event),
          created_at: createdAt
        });
        const part = { id, channel_code: channel, locale, job_run_id: job?.id };
        if (publication) {
          await saveRelease(
            tx,
            { id: releaseId, workspace_id: workspace, revision: 0 },
            {
              due: createdAt,
              added: [part],
              parts: [{ id, update: { data: newPlan(publication, selection.entity_type_id) } }]
            }
          );
        } else await tx.releases.addPart(workspace, releaseId, part);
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
    current: base.releases.current.handler(async ({ input, context }) => {
      requireReleaseAccess(context.event.context.access!);
      const { db } = context;
      const { workspace, channel } = input;
      found(await db.locales.getChannel(workspace, channel), 'Channel not found');
      const unsent = await db.releases.unsentPublications(workspace, channel);
      const rows = await db.releases.listParts(workspace, [
        ...new Set(unsent.map(({ release_id }) => release_id))
      ]);
      const confirmed = new Set(unsent.map(({ id }) => id));
      const next = new Map<string, { row: ReleaseSummary; at: number }>();
      for (const row of rows) {
        const plan = confirmed.has(row.id) ? publicationOf(row) : null;
        if (plan === null) continue;
        const { timing } = plan.options;
        // One without a time goes as soon as it can
        const at = timing.mode === 'scheduled' ? Date.parse(timing.at) : row.created_at.getTime();
        const earlier = next.get(row.locale);
        if (earlier === undefined || at < earlier.at) next.set(row.locale, { row, at });
      }
      return {
        live: (await db.releases.latestPublished(workspace, channel)).map(toApi),
        next: [...next.values()].map(({ row }) => toApi(row))
      };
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
      const { workspace, channel, id, ...page } = input;
      const row = found(
        await context.db.releases.getSummary(workspace, channel, id),
        'Release not found'
      );
      return criteriaOf(context.db, workspace, row, page);
    }),
    check: base.releases.check.handler(({ input, context }) => {
      const { workspace, channel, options, selection } = input;
      return change(
        context,
        input,
        checkRelease(context.event, {
          options,
          selection,
          plan: async ({ parts }, tx) => {
            const { channel_code, locale } = parts[0]!.row;
            await requireTargets(tx, workspace, channel, options);
            if (selection !== undefined && selection.ids === undefined) {
              await requireCriteria(tx, context.event, { workspace, channel, locale, selection });
            }
            return [{ channel_code, locale, options }];
          }
        })
      );
    }),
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
      change(context, input, confirmRelease(context.event))
    ),
    approve: base.releases.approve.handler(({ input, context }) =>
      change(context, input, approveRelease(context.event))
    ),
    cancel: base.releases.cancel.handler(({ input, context }) =>
      change(context, input, cancelRelease)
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
          const releaseId = randomUUID();
          await tx.releases.createRelease({
            id: releaseId,
            workspace_id: workspace,
            name: source.name,
            created_by: user,
            token_id: tokenIdOf(context.event),
            created_at: now,
            selection: { entity_type_id: selectionType, ids: productIds }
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
          const capture = {
            captured_at: now,
            selected_products: productIds.length,
            excluded_products: 0,
            records: targets.reduce((total, target) => total + target.records, 0),
            snapshot: null,
            versions: await restoredVersions(tx, plan.restored)
          };
          await saveRelease(
            tx,
            { id: releaseId, workspace_id: workspace, revision: 0 },
            {
              due: approval === null ? now : null,
              added: [
                {
                  id: creation.release_id,
                  channel_code: channel,
                  locale: source.locale,
                  rollback_source_id: id
                }
              ],
              parts: [{ id: creation.release_id, update: { data, capture } }]
            }
          );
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

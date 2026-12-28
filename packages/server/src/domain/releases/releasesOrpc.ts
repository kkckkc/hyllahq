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
import type { ReleaseSummary } from './db/releasesDatabase';
import { comparePublication, publicationOf } from './publicationPlan';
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
  validateSchedule
} from './releaseCommands';
import { criteriaSearch } from './releaseCriteria';
import { releaseJobType, releaseLocaleMatches } from './releaseJob';
import { newPlan, saveRelease } from './releaseStore';
import { requireCriteria } from './requireCriteria';
import {
  createRollback,
  describeRollback,
  ofOneChannel,
  previewRollback
} from './rollbackCommands';

type ReleaseInput = { workspace: string; channel: string; id: string; revision: number };
type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(releasesContract).$context<Context>().use(enforceAccess);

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
        const { workspace, channel, id, selection, ...page } = input;
        return context.db.core.readSnapshot(async tx => {
          const source = found(
            await tx.releases.getSummary(workspace, channel, id),
            'Release not found'
          );
          return ofOneChannel(await previewRollback(tx, workspace, [source], selection, page));
        });
      }),
      create: base.releases.rollback.create.handler(({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, id } = input;
        return context.db.core.transaction(async tx => {
          const source = found(
            await tx.releases.getSummary(workspace, channel, id),
            'Release not found'
          );
          const made = await createRollback(tx, context.event, workspace, [source], input);
          const [row] = await tx.releases.listParts(workspace, [made]);
          return toApi(found(row ?? null, 'Release not found'));
        });
      }),
      details: base.releases.rollback.details.handler(async ({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, channel, id, ...page } = input;
        const row = found(
          await context.db.releases.getSummary(workspace, channel, id),
          'Release not found'
        );
        return ofOneChannel(await describeRollback(context.db, workspace, [row], page));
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

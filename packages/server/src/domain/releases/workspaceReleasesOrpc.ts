import { randomUUID } from 'node:crypto';
import type { LivePreview } from '@hyllahq/api-types/deliveriesContract';
import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import { workspaceReleasesContract } from '@hyllahq/api-types/workspaceReleasesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { userNames } from '../auth/userNames';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { countMatches, reasonOf } from '../liveDeliveries/liveCriteria';
import { readTitles } from '../variants/variantTree';
import { publicationOf } from './publicationPlan';
import { receiverRefusals } from './receiverRefusals';
import { requireReleaseAccess } from './releaseAccess';
import { criteriaOf, issueKind, toReleaseApi } from './releaseApi';
import {
  approveRelease,
  badRequest,
  cancelRelease,
  changeRelease,
  checkRelease,
  type Command,
  confirmRelease,
  retryRelease,
  validateSchedule
} from './releaseCommands';
import { type PartPlace, placeKey, planParts } from './releaseParts';
import { forecastRelease } from './releaseForecast';
import { newPlan, type PlannedRelease, saveRelease } from './releaseStore';
import { requireCriteria } from './requireCriteria';
import { createRollback, describeRollback, previewRollback } from './rollbackCommands';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(workspaceReleasesContract).$context<Context>().use(enforceAccess);

const loadTargets = async (db: DatabaseAdapter, workspace: string, ids: readonly string[]) => {
  const targets: DeliveryTargetDb[] = [];
  for (const id of new Set(ids)) {
    const target = await db.deliveries.getTargetById(id);
    if (target?.workspace_id === workspace) targets.push(target);
  }
  return targets;
};

const requireParts = async (
  db: DatabaseAdapter,
  workspace: string,
  options: PublicationOptions,
  known: PlannedRelease['parts'] = []
) => {
  const planned = planParts(
    options,
    await loadTargets(db, workspace, options.targets),
    known.map(({ row, plan }) => ({
      channel_code: row.channel_code,
      locale: row.locale,
      targets: plan.options.targets
    }))
  );
  if (typeof planned === 'string') throw badRequest(planned);
  return planned;
};

/** Refuses criteria that none of the channels can use. Where only some cannot, those tell why. */
const requireSelection = async (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  workspace: string,
  selection: ReleaseSelection,
  places: readonly PartPlace[]
) => {
  found(
    await db.entities.getEntityType(workspace, selection.entity_type_id),
    'Entity type not found'
  );
  if (selection.ids !== undefined) return;
  let problem: ORPCError<string, unknown> | null = null;
  for (const { channel_code: channel, locale } of places) {
    try {
      await requireCriteria(db, event, { workspace, channel, locale, selection });
      return;
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error;
      problem ??= error;
    }
  }
  if (problem !== null) throw problem;
};

const readRelease = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const release = found(await db.releases.getRelease(workspace, id), 'Release not found');
  const rows = await db.releases.listParts(workspace, [id]);
  if (rows.length === 0) throw new ORPCError('NOT_FOUND', { message: 'Release not found' });
  return { release, rows };
};

type Described = Parameters<typeof toReleaseApi>;

/** Releases as they are returned, with their channel releases by the release. */
const describeAll = async (
  db: DatabaseAdapter,
  releases: readonly Described[0][],
  rows: ReadonlyMap<string, Described[1]>
) => {
  const ids = releases.map(release => release.id);
  const changed = await db.releases.countChanged(ids);
  const rolledBack = await db.releases.rolledBackBy(ids);
  const names = await userNames(
    db,
    releases.map(release => release.created_by)
  );
  return releases.map(release =>
    toReleaseApi(release, rows.get(release.id) ?? [], {
      changed: changed.get(release.id) ?? 0,
      creator: names.get(release.created_by) ?? null,
      rolledBackBy: rolledBack.get(release.id) ?? null
    })
  );
};

const describe = async (db: DatabaseAdapter, release: Described[0], rows: Described[1]) =>
  (await describeAll(db, [release], new Map([[release.id, rows]])))[0]!;

const filterOf = <T extends { since?: string | undefined }>({ since, ...filter }: T) => ({
  ...filter,
  since: since === undefined ? undefined : new Date(since)
});

/** Saved views are searched as whoever asks, which a token is not. */
const refuseTokenViews = (event: AuthenticatedEvent, selection: ReleaseSelection) => {
  if (selection.view_id !== undefined && tokenIdOf(event) !== null) {
    throw badRequest('Saved views belong to people, so an API token cannot use them');
  }
};

const change = async (
  { db, event }: Context,
  input: { workspace: string; id: string; revision: number },
  command: Command
) => {
  requireReleaseAccess(event.context.access!);
  await changeRelease(db, input, command);
  const { release, rows } = await readRelease(db, input.workspace, input.id);
  return describe(db, release, rows);
};

const router = base.router({
  workspaceReleases: {
    create: base.workspaceReleases.create.handler(async ({ input, context }) => {
      const { workspace, name, options, copy_of } = input;
      const { db, event } = context;
      requireReleaseAccess(event.context.access!);
      await requireWorkspace(db, workspace);
      validateSchedule(options);
      const id = randomUUID();
      const now = new Date();
      await db.core.transaction(async tx => {
        const copied = copy_of === undefined ? null : await readRelease(tx, workspace, copy_of);
        if (copied?.rows.some(row => row.rollback_source_id !== null)) {
          throw badRequest('A rollback cannot be made into a new release');
        }
        const selection = (input.selection ?? copied?.release.selection)!;
        const planned = await requireParts(tx, workspace, options);
        await requireSelection(tx, event, workspace, selection, planned);
        await tx.releases.createRelease({
          id,
          workspace_id: workspace,
          name,
          selection,
          created_by: event.context.user.id,
          token_id: tokenIdOf(event),
          created_at: now
        });
        const parts = planned.map(part => ({ ...part, id: randomUUID() }));
        await saveRelease(
          tx,
          { id, workspace_id: workspace, revision: 0 },
          {
            due: now,
            added: parts,
            parts: parts.map(part => ({
              id: part.id,
              update: { data: newPlan(part.options, selection.entity_type_id) }
            }))
          }
        );
      });
      const { release, rows } = await readRelease(db, workspace, id);
      return describe(db, release, rows);
    }),
    list: base.workspaceReleases.list.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, ...filter } = input;
      await requireWorkspace(db, workspace);
      const releases = await db.releases.listReleases(workspace, filterOf(filter));
      const ids = releases.map(release => release.id);
      const rows = Map.groupBy(await db.releases.listParts(workspace, ids), row => row.release_id);
      return describeAll(db, releases, rows);
    }),
    counts: base.workspaceReleases.counts.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, ...filter } = input;
      await requireWorkspace(db, workspace);
      return db.releases.countReleases(workspace, filterOf(filter));
    }),
    get: base.workspaceReleases.get.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { release, rows } = await readRelease(db, input.workspace, input.id);
      return describe(db, release, rows);
    }),
    criteria: base.workspaceReleases.criteria.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, id, ...page } = input;
      const { rows } = await readRelease(db, workspace, id);
      const [first] = rows;
      const criteria = await criteriaOf(db, workspace, first!, page);
      const channels = [];
      for (const row of rows) {
        const made = await db.releases.getCriteria(workspace, row.channel_code, row.id);
        if (made?.resolved == null) continue;
        const { matched, ineligible, not_ready } = made.resolved;
        channels.push({
          channel: row.channel_code,
          locale: row.locale,
          matched,
          ineligible,
          not_ready
        });
      }
      return { criteria, channels };
    }),
    issues: base.workspaceReleases.issues.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, id, kind, offset, limit } = input;
      const { release, rows } = await readRelease(db, workspace, id);
      const issues =
        kind === 'refused'
          ? await receiverRefusals(db, rows)
          : rows.flatMap(row =>
              (publicationOf(row)?.issues ?? [])
                .filter(issue => kind === undefined || issueKind(issue) === kind)
                .map(issue => ({ ...issue, channel: row.channel_code, locale: row.locale }))
            );
      const page = issues.slice(offset, offset + limit);
      const ids = [...new Set(page.flatMap(issue => [issue.product_id, issue.entity_id]))];
      return {
        revision: release.revision,
        total: issues.length,
        issues: page,
        titles: Object.fromEntries(ids.length === 0 ? [] : await readTitles(db, workspace, ids))
      };
    }),
    changes: base.workspaceReleases.changes.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, id, offset, limit, ...filter } = input;
      const { rows } = await readRelease(db, workspace, id);
      const parts = new Map(rows.map(row => [row.id, { row, plan: publicationOf(row) }]));
      const listed = await db.releases.listChanges(id, { ...filter, offset, limit });
      const products = [...Map.groupBy(listed, change => change.product_id)].map(
        ([product_id, changes]) => ({
          product_id,
          changes: changes.map(({ release_id, product_id: _product, ...change }) => {
            const { row, plan } = parts.get(release_id)!;
            const target = plan?.targets.find(one => one.id === change.target_id);
            return {
              ...change,
              target: target?.name ?? change.target_id,
              channel: row.channel_code,
              locale: row.locale
            };
          })
        })
      );
      const ids = [
        ...new Set(listed.flatMap(({ product_id, entity_id }) => [product_id, entity_id]))
      ];
      return {
        recorded: [...parts.values()].some(({ plan }) => plan?.compared === true),
        total: await db.releases.countChanges(id, filter),
        products,
        titles: Object.fromEntries(ids.length === 0 ? [] : await readTitles(db, workspace, ids))
      };
    }),
    forecast: base.workspaceReleases.forecast.handler(async ({ input, context: { db, event } }) => {
      const access = event.context.access!;
      requireReleaseAccess(access);
      const { workspace, targets, ...asked } = input;
      refuseTokenViews(event, asked.selection);
      return forecastRelease(db, access, {
        ...asked,
        workspace,
        user: event.context.user.id,
        targets: await loadTargets(db, workspace, targets)
      });
    }),
    preview: base.workspaceReleases.preview.handler(async ({ input, context: { db, event } }) => {
      const access = event.context.access!;
      requireReleaseAccess(access);
      const { workspace, selection } = input;
      if (selection.ids !== undefined) throw badRequest('Give a filter or a saved view');
      refuseTokenViews(event, selection);
      const targets = await loadTargets(db, workspace, input.targets);
      const results = new Map<string, Pick<LivePreview, 'matched' | 'problem'>>();
      for (const target of targets) {
        if (results.has(placeKey(target))) continue;
        const channel = found(
          await db.locales.getChannel(workspace, target.channel_code),
          'Channel not found'
        );
        const asked = {
          workspace_id: workspace,
          created_by: event.context.user.id,
          locale: target.locale,
          selection
        };
        try {
          const matched = await countMatches(db, access, asked, channel);
          results.set(placeKey(target), { matched, problem: null });
        } catch (error) {
          const problem = reasonOf(error);
          if (problem === null) throw error;
          results.set(placeKey(target), {
            matched: null,
            problem: problem as LivePreview['problem']
          });
        }
      }
      return targets.map(target => ({ target_id: target.id, ...results.get(placeKey(target))! }));
    }),
    check: base.workspaceReleases.check.handler(({ input, context }) => {
      const { workspace, options, selection } = input;
      return change(
        context,
        input,
        checkRelease(context.event, {
          options,
          selection,
          plan: async ({ parts }, tx) => {
            const planned = await requireParts(tx, workspace, options, parts);
            if (selection !== undefined) {
              await requireSelection(tx, context.event, workspace, selection, planned);
            }
            return planned;
          }
        })
      );
    }),
    confirm: base.workspaceReleases.confirm.handler(({ input, context }) =>
      change(context, input, confirmRelease(context.event))
    ),
    approve: base.workspaceReleases.approve.handler(({ input, context }) =>
      change(context, input, approveRelease(context.event))
    ),
    cancel: base.workspaceReleases.cancel.handler(({ input, context }) =>
      change(context, input, cancelRelease)
    ),
    retry: base.workspaceReleases.retry.handler(({ input, context }) =>
      change(context, input, retryRelease(input.targets))
    ),
    rollback: {
      preview: base.workspaceReleases.rollback.preview.handler(({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, id, selection, ...page } = input;
        return context.db.core.readSnapshot(async tx => {
          const { rows } = await readRelease(tx, workspace, id);
          return previewRollback(tx, workspace, rows, selection, page);
        });
      }),
      create: base.workspaceReleases.rollback.create.handler(({ input, context }) => {
        requireReleaseAccess(context.event.context.access!);
        const { workspace, id } = input;
        return context.db.core.transaction(async tx => {
          const source = await readRelease(tx, workspace, id);
          const made = await createRollback(tx, context.event, workspace, source.rows, input);
          const { release, rows } = await readRelease(tx, workspace, made);
          return describe(tx, release, rows);
        });
      }),
      details: base.workspaceReleases.rollback.details.handler(
        async ({ input, context: { db, event } }) => {
          requireReleaseAccess(event.context.access!);
          const { workspace, id, ...page } = input;
          const { rows } = await readRelease(db, workspace, id);
          return describeRollback(db, workspace, rows, page);
        }
      )
    }
  }
});

export const createWorkspaceReleasesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

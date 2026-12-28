import { randomUUID } from 'node:crypto';
import type { LivePreview } from '@hyllahq/api-types/liveDeliveriesContract';
import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import { workspaceReleasesContract } from '@hyllahq/api-types/workspaceReleasesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { countMatches, reasonOf } from '../liveDeliveries/liveCriteria';
import { readTitles } from '../variants/variantTree';
import { publicationOf } from './publicationPlan';
import { requireReleaseAccess } from './releaseAccess';
import { criteriaOf, toReleaseApi } from './releaseApi';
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
import { newPlan, type PlannedRelease, saveRelease } from './releaseStore';
import { requireCriteria } from './requireCriteria';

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

const change = async (
  { db, event }: Context,
  input: { workspace: string; id: string; revision: number },
  command: Command
) => {
  requireReleaseAccess(event.context.access!);
  await changeRelease(db, input, command);
  const { release, rows } = await readRelease(db, input.workspace, input.id);
  return toReleaseApi(release, rows);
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
      return toReleaseApi(release, rows);
    }),
    list: base.workspaceReleases.list.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { workspace, ...page } = input;
      await requireWorkspace(db, workspace);
      const releases = await db.releases.listReleases(workspace, page);
      const rows = Map.groupBy(
        await db.releases.listParts(
          workspace,
          releases.map(release => release.id)
        ),
        row => row.release_id
      );
      return releases.map(release => toReleaseApi(release, rows.get(release.id) ?? []));
    }),
    get: base.workspaceReleases.get.handler(async ({ input, context: { db, event } }) => {
      requireReleaseAccess(event.context.access!);
      const { release, rows } = await readRelease(db, input.workspace, input.id);
      return toReleaseApi(release, rows);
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
      const { workspace, id, offset, limit } = input;
      const { release, rows } = await readRelease(db, workspace, id);
      const issues = rows.flatMap(row =>
        (publicationOf(row)?.issues ?? []).map(issue => ({
          ...issue,
          channel: row.channel_code,
          locale: row.locale
        }))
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
    preview: base.workspaceReleases.preview.handler(async ({ input, context: { db, event } }) => {
      const access = event.context.access!;
      requireReleaseAccess(access);
      const { workspace, selection } = input;
      if (selection.ids !== undefined) throw badRequest('Give a filter or a saved view');
      if (selection.view_id !== undefined && tokenIdOf(event) !== null) {
        throw badRequest('Saved views belong to people, so an API token cannot use them');
      }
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
    )
  }
});

export const createWorkspaceReleasesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

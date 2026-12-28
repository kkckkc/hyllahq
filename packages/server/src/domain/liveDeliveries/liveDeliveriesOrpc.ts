import { randomUUID } from 'node:crypto';
import {
  type LiveDelivery,
  liveDeliveriesContract,
  type LivePreview,
  type LiveRun,
  type LiveSelection
} from '@hyllahq/api-types/liveDeliveriesContract';
import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { toApiRun } from '../deliveries/deliveryRunApi';
import { setScheduleEnabled, triggerSchedule } from '../jobs/scheduling';
import { followedView } from '../releases/releaseCriteria';
import { requireCriteria } from '../releases/requireCriteria';
import { requirePublisher } from '../workspacePublications/publicationAccess';
import type { LiveDeliveryDb, LiveRunDb } from './db/liveDeliveriesDatabase';
import { countMatches, reasonOf } from './liveCriteria';
import { deleteLiveSchedule, liveSchedule, saveLiveSchedule } from './liveDeliverySchedule';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(liveDeliveriesContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toApiRuns = async (
  { db, event }: Context,
  delivery: LiveDeliveryDb,
  runs: readonly LiveRunDb[]
): Promise<LiveRun[]> => {
  if (runs.length === 0) return [];
  const started = Map.groupBy(
    await db.liveDeliveries.targetRuns(runs.map(run => run.id)),
    ({ run }) => run.live_run_id
  );
  const targets = new Map(
    (await db.liveDeliveries.listTargets(delivery.id)).map(target => [target.id, target])
  );
  const access = event.context.access!;
  return Promise.all(
    runs.map(async run => ({
      id: run.id,
      status: run.status,
      reason: run.reason,
      created_at: run.created_at.toISOString(),
      finished_at: run.finished_at?.toISOString() ?? null,
      targets: await Promise.all(
        (started.get(run.id) ?? []).map(async one => {
          // One that has left the live delivery since still shows how it went
          const target =
            targets.get(one.run.target_id) ??
            (await db.deliveries.getTargetById(one.run.target_id))!;
          return {
            channel: one.channel_code,
            name: one.target_name,
            run: toApiRun(access, target, one.run)
          };
        })
      )
    }))
  );
};

const criteriaOf = async (
  db: DatabaseAdapter,
  { workspace_id, owner_id, selection }: LiveDeliveryDb
): Promise<LiveDelivery['criteria']> => {
  if (selection === null) return null;
  const view = await followedView(db, { workspace_id, created_by: owner_id, selection });
  return {
    record_filter: view?.record_filter ?? selection.record_filter ?? null,
    view: view?.name ?? null
  };
};

const toApi = async (context: Context, row: LiveDeliveryDb): Promise<LiveDelivery> => {
  const { db } = context;
  const schedule = await liveSchedule(db, row.id);
  const owner = await db.auth.getUser(row.owner_id);
  const targets = await db.liveDeliveries.listTargets(row.id);
  const labels = new Map<string, string>();
  for (const code of new Set(targets.map(target => target.channel_code))) {
    labels.set(code, (await db.locales.getChannel(row.workspace_id, code))?.label ?? code);
  }
  const { items } = await db.liveDeliveries.listRuns(row.id, 1, 0);
  const [latest] = await toApiRuns(context, row, items);
  return {
    id: row.id,
    name: row.name,
    selection: row.selection,
    criteria: await criteriaOf(db, row),
    when_unmatched: row.when_unmatched,
    recurrence: schedule.recurrence as RecurringRecurrence,
    run_unchanged: row.run_unchanged,
    targets: targets.map(({ id, name, channel_code, locale, enabled }) => ({
      id,
      name,
      channel: channel_code,
      channel_label: labels.get(channel_code) ?? channel_code,
      locale,
      enabled
    })),
    owner: { id: row.owner_id, name: owner?.display_name ?? owner?.username ?? row.owner_id },
    paused: !schedule.enabled,
    pause_reason: schedule.enabled ? null : row.pause_reason,
    next_run_at: schedule.enabled ? schedule.next_occurrence_at.toISOString() : null,
    latest_run: latest ?? null
  };
};

const loadTargets = async (db: DatabaseAdapter, workspace: string, ids: readonly string[]) => {
  const targets: DeliveryTargetDb[] = [];
  for (const id of ids) {
    const target = await db.deliveries.getTargetById(id);
    targets.push(
      found(target?.workspace_id === workspace ? target : null, 'Delivery target not found')
    );
  }
  return targets;
};

/** One target for each channel and locale, which is all that criteria differ by. */
const byScope = (targets: readonly DeliveryTargetDb[]) =>
  Map.groupBy(targets, ({ channel_code, locale }) => JSON.stringify([channel_code, locale]));

const requireSelection = async (
  { db, event }: Context,
  workspace: string,
  selection: LiveSelection,
  targets: readonly DeliveryTargetDb[]
) => {
  found(
    await db.entities.getEntityType(workspace, selection.entity_type_id),
    'Entity type not found'
  );
  for (const [target] of byScope(targets).values()) {
    const { channel_code: channel, locale, name } = target!;
    await requireCriteria(db, event, { workspace, channel, locale, selection }).catch(error => {
      if (!(error instanceof ORPCError)) throw error;
      throw new ORPCError(error.code, { message: `${name}: ${error.message}` });
    });
  }
};

/** Gives the live delivery its targets. Those that leave it are no longer held to its criteria. */
const saveTargets = async (
  tx: DatabaseAdapter,
  { id, workspace_id }: LiveDeliveryDb,
  ids: readonly string[]
) => {
  const before = await tx.liveDeliveries.listTargets(id);
  // In a set order, so that two transactions never wait for each other
  for (const { id: targetId, channel_code } of (await loadTargets(tx, workspace_id, ids)).toSorted(
    (a, b) => (a.id < b.id ? -1 : 1)
  )) {
    const target = found(
      await tx.deliveries.getTarget(workspace_id, channel_code, targetId, true),
      'Delivery target not found'
    );
    if (target.follows === null) {
      throw badRequest(`Choose first whether ${target.name} follows live data or releases`);
    }
    if (target.follows !== 'live') {
      throw badRequest(`${target.name} follows releases and cannot be sent live data`);
    }
    const other = await tx.liveDeliveries.getDeliveryOfTarget(targetId);
    if (other !== null && other.id !== id) {
      throw new ORPCError('CONFLICT', {
        message: `${target.name} already belongs to the live delivery ${other.name}`
      });
    }
  }
  await tx.liveDeliveries.setTargets(id, ids);
  // What no longer matches is found again by the new criteria
  for (const targetId of new Set([...ids, ...before.map(target => target.id)])) {
    await tx.listings.markUnmatched(targetId, null);
  }
};

const load = async (
  db: DatabaseAdapter,
  { workspace, id }: { workspace: string; id: string },
  lock = false
) => {
  const row = await (lock
    ? db.liveDeliveries.getDeliveryForUpdate(id)
    : db.liveDeliveries.getDelivery(id));
  return found(row?.workspace_id === workspace ? row : null, 'Live delivery not found');
};

const audit = (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  action: 'create' | 'update' | 'delete',
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  { id, name, workspace_id }: LiveDeliveryDb
) =>
  recordAudit(tx, auditContextOf(event, workspace_id), [
    { kind: 'live_delivery', targetId: id, label: name, action, old: before, new: after }
  ]);

const audited = async (tx: DatabaseAdapter, row: LiveDeliveryDb) => {
  const { recurrence, enabled } = await liveSchedule(tx, row.id);
  const targets = (await tx.liveDeliveries.listTargets(row.id)).map(target => target.id);
  return snapshot(row, { recurrence, paused: !enabled, targets });
};

/** Changes a live delivery, its targets and its schedule, which the audit log records. */
const change = (
  context: Context,
  input: { workspace: string; id: string },
  apply: (tx: DatabaseAdapter, row: LiveDeliveryDb) => Promise<LiveDeliveryDb>
) => {
  const { db, event } = context;
  requirePublisher(event.context.access!);
  return db.core.transaction(async tx => {
    const row = await load(tx, input, true);
    const before = await audited(tx, row);
    const updated = await apply(tx, row);
    await tx.liveDeliveries.updateDelivery(updated);
    await audit(tx, event, 'update', before, await audited(tx, updated), updated);
    return toApi({ db: tx, event }, updated);
  });
};

const router = base.router({
  liveDeliveries: {
    list: base.liveDeliveries.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      requirePublisher(context.event.context.access!);
      const rows = await context.db.liveDeliveries.listDeliveries(input.workspace, input.channel);
      return Promise.all(rows.map(row => toApi(context, row)));
    }),

    get: base.liveDeliveries.get.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      return toApi(context, await load(context.db, input));
    }),

    create: base.liveDeliveries.create.handler(async ({ input, context }) => {
      const { db, event } = context;
      const { workspace, targets, recurrence, selection, ...settings } = input;
      await requireWorkspace(db, workspace);
      requirePublisher(event.context.access!);
      if (selection !== null) {
        await requireSelection(
          context,
          workspace,
          selection,
          await loadTargets(db, workspace, targets)
        );
      }
      const now = new Date();
      const row: LiveDeliveryDb = {
        ...settings,
        id: randomUUID(),
        workspace_id: workspace,
        selection,
        owner_id: event.context.user.id,
        pause_reason: null,
        created_at: now,
        updated_at: now
      };
      return db.core.transaction(async tx => {
        await tx.liveDeliveries.createDelivery(row);
        await saveTargets(tx, row, targets);
        await saveLiveSchedule(tx, row.id, recurrence);
        await audit(tx, event, 'create', undefined, await audited(tx, row), row);
        return toApi({ db: tx, event }, row);
      });
    }),

    update: base.liveDeliveries.update.handler(async ({ input, context }) => {
      const { workspace, id: _id, targets, recurrence, selection, ...settings } = input;
      requirePublisher(context.event.context.access!);
      await load(context.db, input);
      if (selection !== null) {
        await requireSelection(
          context,
          workspace,
          selection,
          await loadTargets(context.db, workspace, targets)
        );
      }
      return change(context, input, async (tx, row) => {
        await saveTargets(tx, row, targets);
        await saveLiveSchedule(tx, row.id, recurrence);
        return {
          ...row,
          ...settings,
          selection,
          // The criteria are searched as whoever decided them
          owner_id: context.event.context.user.id,
          updated_at: new Date()
        };
      });
    }),

    delete: base.liveDeliveries.delete.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      await db.core.transaction(async tx => {
        const row = await load(tx, input, true);
        await audit(tx, event, 'delete', await audited(tx, row), undefined, row);
        for (const { id } of await tx.liveDeliveries.listTargets(row.id)) {
          await tx.listings.markUnmatched(id, null);
        }
        await deleteLiveSchedule(tx, row.id);
        await tx.liveDeliveries.deleteDelivery(row.id);
      });
      return { ok: true };
    }),

    pause: base.liveDeliveries.pause.handler(({ input, context }) =>
      change(context, input, async (tx, row) => {
        const schedule = await liveSchedule(tx, row.id);
        await setScheduleEnabled(tx, schedule.id, false);
        return schedule.enabled ? { ...row, pause_reason: null } : row;
      })
    ),

    resume: base.liveDeliveries.resume.handler(({ input, context }) =>
      change(context, input, async (tx, row) => {
        const schedule = await liveSchedule(tx, row.id);
        if (schedule.enabled) return row;
        if ((await tx.liveDeliveries.listTargets(row.id)).length === 0) {
          throw badRequest('Choose where it delivers to first');
        }
        await setScheduleEnabled(tx, schedule.id, true);
        const taken = row.pause_reason === 'owner_access';
        return {
          ...row,
          pause_reason: null,
          ...(taken ? { owner_id: context.event.context.user.id, updated_at: new Date() } : {})
        };
      })
    ),

    run: base.liveDeliveries.run.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const row = await load(context.db, input);
      await triggerSchedule(context.db, (await liveSchedule(context.db, row.id)).id);
      return toApi(context, row);
    }),

    runs: base.liveDeliveries.runs.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const row = await load(context.db, input);
      const { items, total } = await context.db.liveDeliveries.listRuns(
        row.id,
        input.limit,
        input.offset
      );
      return { items: await toApiRuns(context, row, items), total };
    }),

    preview: base.liveDeliveries.preview.handler(async ({ input, context }) => {
      const { workspace, selection } = input;
      const { db, event } = context;
      const access = event.context.access!;
      await requireWorkspace(db, workspace);
      requirePublisher(access);
      found(
        await db.entities.getEntityType(workspace, selection.entity_type_id),
        'Entity type not found'
      );
      const targets = await loadTargets(db, workspace, input.targets);
      const results = new Map<string, Pick<LivePreview, 'matched' | 'problem'>>();
      for (const [scope, [target]] of byScope(targets)) {
        const { channel_code, locale } = target!;
        const channel = found(
          await db.locales.getChannel(workspace, channel_code),
          'Channel not found'
        );
        const asked = {
          workspace_id: workspace,
          created_by: event.context.user.id,
          locale,
          selection
        };
        try {
          const matched = await countMatches(db, access, asked, channel);
          results.set(scope, { matched, problem: null });
        } catch (error) {
          const problem = reasonOf(error);
          if (problem === null) throw error;
          results.set(scope, { matched: null, problem: problem as LivePreview['problem'] });
        }
      }
      return targets.map(({ id, channel_code, locale }) => ({
        target_id: id,
        ...results.get(JSON.stringify([channel_code, locale]))!
      }));
    })
  }
});

export const createLiveDeliveriesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));

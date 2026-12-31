import { randomUUID } from 'node:crypto';
import type { DeliveryTarget, LivePreview } from '@hyllahq/api-types/deliveriesContract';
import type { LiveSelection, LiveState, liveSettingsSchema } from '@hyllahq/api-types/liveDelivery';
import type { Access } from '@hyllahq/api-types/permissions';
import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import { ORPCError } from '@orpc/server';
import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf, isTokenCall } from '../../middleware/auth';
import { recordAudit } from '../audit/auditService';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { missingSourcesOf, missingSourcesRefusal } from '../deliveries/missingSources';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { followedView } from '../releases/releaseCriteria';
import { requireCriteria } from '../releases/requireCriteria';
import { mayPublish, requirePublisher } from '../workspacePublications/publicationAccess';
import type { LiveDeliveryDb } from './db/liveDeliveriesDatabase';
import { countMatches, reasonOf } from './liveCriteria';
import {
  deleteLiveSchedule,
  fullSchedule,
  liveSchedule,
  liveScheduleName,
  saveFullSchedule,
  saveLiveSchedule,
  setLiveEnabled
} from './liveDeliverySchedule';

type LiveSettings = z.output<typeof liveSettingsSchema>;

const criteriaOf = async (
  db: DatabaseAdapter,
  { workspace_id, owner_id, selection }: LiveDeliveryDb
): Promise<NonNullable<LiveState['settings']>['criteria']> => {
  if (selection === null) return null;
  const view = await followedView(db, { workspace_id, created_by: owner_id, selection });
  return {
    record_filter: view?.record_filter ?? selection.record_filter ?? null,
    view: view?.name ?? null
  };
};

/** How the target is kept up to date; what it is sent is only told to those who may publish. */
export const liveStateOf = async (
  db: DatabaseAdapter,
  access: Access,
  targetId: string
): Promise<DeliveryTarget['live']> => {
  const live = await db.liveDeliveries.getDeliveryOfTarget(targetId);
  const schedule = live && (await db.jobs.getScheduleByName(liveScheduleName(live.id)));
  if (!live || !schedule) return null;
  const full = await fullSchedule(db, live.id);
  const state = {
    recurrence: schedule.recurrence as RecurringRecurrence,
    paused: !schedule.enabled,
    pause_reason: schedule.enabled ? null : live.pause_reason,
    next_run_at: schedule.enabled ? schedule.next_occurrence_at.toISOString() : null,
    full_recurrence: (full?.recurrence ?? null) as RecurringRecurrence | null,
    next_full_run_at: full?.enabled ? full.next_occurrence_at.toISOString() : null
  };
  if (!mayPublish(access)) return { ...state, settings: null };
  const owner = await db.auth.getUser(live.owner_id);
  return {
    ...state,
    settings: {
      selection: live.selection,
      criteria: await criteriaOf(db, live),
      when_unmatched: live.when_unmatched,
      run_unchanged: live.run_unchanged,
      owner: { id: live.owner_id, name: owner?.display_name ?? owner?.username ?? live.owner_id }
    }
  };
};

/** Locks how the target is kept up to date. Call it before locking the target, as its job does. */
export const lockLive = async (tx: DatabaseAdapter, targetId: string) => {
  const live = await tx.liveDeliveries.getDeliveryOfTarget(targetId);
  return live && tx.liveDeliveries.getDeliveryForUpdate(live.id);
};

const audited = async (tx: DatabaseAdapter, targetId: string) => {
  const live = await tx.liveDeliveries.getDeliveryOfTarget(targetId);
  if (live === null) return null;
  const { recurrence, enabled } = await liveSchedule(tx, live.id);
  const full_recurrence = (await fullSchedule(tx, live.id))?.recurrence ?? null;
  const { selection, when_unmatched, run_unchanged, owner_id } = live;
  return {
    recurrence,
    full_recurrence,
    paused: !enabled,
    selection,
    when_unmatched,
    run_unchanged,
    owner_id
  };
};

/** The criteria are searched as whoever saves them, so that has to be a person. */
const requirePerson = (event: AuthenticatedEvent) => {
  requirePublisher(event.context.access!);
  if (isTokenCall(event)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'How a target is kept up to date cannot be set by API tokens'
    });
  }
};

/** Stops keeping the target up to date. It keeps what it holds, also what no longer matched. */
export const deleteLive = async (tx: DatabaseAdapter, live: LiveDeliveryDb, targetId: string) => {
  await tx.listings.markUnmatched(targetId, null);
  await deleteLiveSchedule(tx, live.id);
  await tx.liveDeliveries.deleteDelivery(live.id);
};

const saveSettings = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  target: DeliveryTargetDb,
  existing: LiveDeliveryDb | null,
  { recurrence, full_recurrence, ...settings }: LiveSettings
) => {
  requirePerson(event);
  if (target.follows !== 'live') {
    throw new ORPCError('BAD_REQUEST', {
      message:
        target.follows === null
          ? `Choose first whether ${target.name} follows live data or releases`
          : `${target.name} follows releases and cannot be sent live data`
    });
  }
  if (full_recurrence !== null && target.send !== 'changes') {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Only a target that is sent only changes can have a schedule for full deliveries'
    });
  }
  const { workspace_id, channel_code, locale } = target;
  const { selection } = settings;
  if (selection !== null) {
    if ((await tx.entities.getEntityType(workspace_id, selection.entity_type_id)) === null) {
      throw new ORPCError('NOT_FOUND', { message: 'Entity type not found' });
    }
    await requireCriteria(tx, event, {
      workspace: workspace_id,
      channel: channel_code,
      locale,
      selection
    });
  }
  const now = new Date();
  const saved: LiveDeliveryDb = {
    ...settings,
    id: existing?.id ?? randomUUID(),
    workspace_id,
    name: target.name,
    owner_id: event.context.user.id,
    pause_reason: null,
    full_due: full_recurrence !== null && (existing?.full_due ?? false),
    created_at: existing?.created_at ?? now,
    updated_at: now
  };
  if (existing === null) await tx.liveDeliveries.createDelivery(saved, target.id);
  else await tx.liveDeliveries.updateDelivery(saved);
  await saveLiveSchedule(tx, saved.id, recurrence);
  await saveFullSchedule(tx, saved.id, full_recurrence);
  // What no longer matches is found again by the new criteria
  await tx.listings.markUnmatched(target.id, null);
  // Whoever saves it can run it, which is all it was waiting for
  if (existing?.pause_reason === 'owner_access' && target.enabled) {
    await setLiveEnabled(tx, saved.id, true);
  }
};

/** Pauses or resumes the schedules along with its target. */
const switchSchedule = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  live: LiveDeliveryDb,
  enabled: boolean
) => {
  const schedule = await liveSchedule(tx, live.id);
  if (schedule.enabled === enabled) return;
  if (enabled && live.pause_reason === 'owner_access') {
    requirePerson(event);
    await tx.liveDeliveries.updateDelivery({
      ...live,
      pause_reason: null,
      owner_id: event.context.user.id,
      updated_at: new Date()
    });
  }
  await setLiveEnabled(tx, live.id, enabled);
};

/**
 * Refuses to turn on updates that can only fail. Those that are on already stay so, for the target
 * to be mended or for its runs to tell what is wrong.
 */
const requireSources = async (tx: DatabaseAdapter, target: DeliveryTargetDb) => {
  const channel = await tx.locales.getChannel(target.workspace_id, target.channel_code);
  const missing = channel === null ? [] : await missingSourcesOf(tx, channel)(target);
  if (missing.length > 0) throw missingSourcesRefusal(target, missing);
};

/**
 * Saves how a target is kept up to date along with the target itself, which the audit log records.
 * Settings that are left out stay, and null ends it.
 */
export const applyLive = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  target: DeliveryTargetDb,
  existing: LiveDeliveryDb | null,
  { live, enabled }: { live?: LiveSettings | null | undefined; enabled?: boolean | undefined }
) => {
  const before = await audited(tx, target.id);
  if (live === null) {
    if (existing !== null) {
      requirePublisher(event.context.access!);
      await deleteLive(tx, existing, target.id);
    }
  } else if (live !== undefined) {
    await saveSettings(tx, event, target, existing, live);
  } else if (existing !== null && existing.name !== target.name) {
    await tx.liveDeliveries.updateDelivery({ ...existing, name: target.name });
  }
  let current = await tx.liveDeliveries.getDeliveryOfTarget(target.id);
  // Each delivery is a full one, so it needs no others
  if (current !== null && target.send !== 'changes') {
    await saveFullSchedule(tx, current.id, null);
    if (current.full_due) {
      current = { ...current, full_due: false };
      await tx.liveDeliveries.updateDelivery(current);
    }
  }
  if (current !== null && (enabled !== undefined || !target.enabled)) {
    await switchSchedule(tx, event, current, target.enabled);
  }
  const after = await audited(tx, target.id);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  if (after !== null && (before === null || (before.paused && !after.paused))) {
    await requireSources(tx, target);
  }
  await recordAudit(tx, auditContextOf(event, target.workspace_id), [
    {
      kind: 'delivery_target',
      targetId: target.id,
      label: target.name,
      action: 'update',
      old: { live: before },
      new: { live: after }
    }
  ]);
};

/** How many products of the channel match, of how many it publishes of the entity type. */
export const previewLive = async (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  channel: ChannelDb,
  locale: string,
  selection: LiveSelection
) => {
  const access = event.context.access!;
  const asked = {
    workspace_id: channel.workspace_id,
    created_by: event.context.user.id,
    locale,
    selection
  };
  const everything = {
    ...asked,
    selection: {
      entity_type_id: selection.entity_type_id,
      record_filter: { match: 'all' as const, conditions: [] }
    }
  };
  const total = await countMatches(db, access, everything, channel);
  try {
    return { matched: await countMatches(db, access, asked, channel), problem: null, total };
  } catch (error) {
    const problem = reasonOf(error);
    if (problem === null) throw error;
    return { matched: null, problem: problem as LivePreview['problem'], total };
  }
};

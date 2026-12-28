import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell } from '../notifications/tell';
import type { PublicationData } from './db/releasesDatabase';
import {
  isSending,
  loadRelease,
  type PlannedRelease,
  type ReleaseUpdate,
  saveRelease
} from './releaseStore';

/** The error of a release whose target was sent something else since it was confirmed. */
export const TARGET_CHANGED = 'target_changed';

/**
 * Has the release checked, confirmed and signed off again, and frozen when that is done. All its
 * channels are, as they are signed off together and frozen from the same moment.
 */
export const checkAgain = (parts: PlannedRelease['parts']): ReleaseUpdate => ({
  due: null,
  parts: parts
    .filter(({ plan }) => plan.state === 'scheduled' || plan.state === 'waiting_approval')
    .map(({ row, plan }) => ({
      id: row.id,
      update: {
        data: {
          ...plan,
          state: 'checked',
          error: TARGET_CHANGED,
          approval_role: null,
          approval_label: null,
          approved_by: null,
          approved_name: null,
          approved_at: null
        },
        reset: true
      }
    }))
});

/** The channels of a release, as they are told in a message. */
export const channelLabels = async (
  db: DatabaseAdapter,
  workspace: string,
  parts: PlannedRelease['parts']
) => {
  const labels = new Map(
    (await db.locales.listChannels(workspace)).map(channel => [channel.code, channel.label])
  );
  const codes = new Set(parts.map(({ row }) => row.channel_code));
  return [...codes].map(code => labels.get(code) ?? code).join(', ');
};

/** Tells whoever made the release that it waits for them again, because of what the target got. */
export const notifyRecheck = async (
  db: DatabaseAdapter,
  { release, parts }: PlannedRelease,
  targetId: string
) => {
  const changed = parts.find(({ plan }) => plan.targets.some(target => target.id === targetId));
  const { row } = changed ?? parts[0]!;
  const params: Extract<NotificationParams, { type: 'release.recheck' }> = {
    type: 'release.recheck',
    release: release.name,
    channel: await channelLabels(db, release.workspace_id, parts),
    target: changed?.plan.targets.find(target => target.id === targetId)?.name ?? ''
  };
  await tell(db, {
    workspace: release.workspace_id,
    user: release.created_by,
    params,
    key: `release.recheck:${release.id}:${release.revision}`,
    channel: row.channel_code,
    release: row.id
  });
};

/** Whether the target was sent something else since the release was planned for it. */
export const isStale = async (
  db: DatabaseAdapter,
  planned: Pick<PublicationData['targets'][number], 'id' | 'held_run'>
) =>
  planned.held_run !== undefined &&
  ((await db.deliveries.getHolding(planned.id))?.run_id ?? null) !== planned.held_run;

/**
 * Has the releases that wait to be sent to the target checked again, as they were planned against
 * what it held before. One underway is held back for this target alone when its turn comes. A
 * rollback knows by itself whether what it undoes is still there.
 */
export const holdWaitingReleases = async (db: DatabaseAdapter, target: DeliveryTargetDb) => {
  const { workspace_id: workspace, channel_code: channel } = target;
  for (const waiting of await db.releases.unsentPublications(workspace, channel)) {
    if (!waiting.targets.includes(target.id)) continue;
    const loaded = await loadRelease(db, workspace, waiting.release_id);
    const plan = loaded?.parts.find(({ row }) => row.id === waiting.id)?.plan;
    if (
      loaded === null ||
      plan === undefined ||
      plan.rollback !== undefined ||
      (plan.state !== 'scheduled' && plan.state !== 'waiting_approval') ||
      isSending(loaded.parts)
    ) {
      continue;
    }
    const planned = plan.targets.find(item => item.id === target.id);
    if (planned === undefined || !(await isStale(db, planned))) continue;
    if (await saveRelease(db, loaded.release, checkAgain(loaded.parts))) {
      await notifyRecheck(db, loaded, target.id);
    }
  }
};

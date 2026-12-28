import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell } from '../notifications/tell';
import type { PublicationData, PublicationUpdate, ReleaseSummary } from './db/releasesDatabase';
import { publicationOf } from './publicationPlan';

/** The error of a release whose target was sent something else since it was confirmed. */
export const TARGET_CHANGED = 'target_changed';

/** Has the release checked, confirmed and signed off again, and frozen when that is done. */
export const checkAgain = (plan: PublicationData): PublicationUpdate => ({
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
  due: null,
  reset: true
});

/** Tells whoever made the release that it waits for them again. */
export const notifyRecheck = async (
  db: DatabaseAdapter,
  workspace: string,
  release: ReleaseSummary,
  target: string
) => {
  const channel = await db.locales.getChannel(workspace, release.channel_code);
  const params: Extract<NotificationParams, { type: 'release.recheck' }> = {
    type: 'release.recheck',
    release: release.name,
    channel: channel?.label ?? release.channel_code,
    target
  };
  await tell(db, {
    workspace,
    user: release.created_by,
    params,
    key: `release.recheck:${release.id}:${release.publication_revision}`,
    channel: release.channel_code,
    release: release.id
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
  for (const { id, targets } of await db.releases.unsentPublications(workspace, channel)) {
    if (!targets.includes(target.id)) continue;
    const row = await db.releases.getSummary(workspace, channel, id);
    const plan = row === null ? null : publicationOf(row);
    if (
      row === null ||
      plan === null ||
      plan.rollback !== undefined ||
      (plan.state !== 'scheduled' && plan.state !== 'waiting_approval') ||
      plan.targets.some(planned => planned.run_id !== null)
    ) {
      continue;
    }
    const planned = plan.targets.find(item => item.id === target.id);
    if (planned === undefined || !(await isStale(db, planned))) continue;
    if (
      await db.releases.updatePublication(workspace, id, row.publication_revision, checkAgain(plan))
    ) {
      await notifyRecheck(db, workspace, row, target.name);
    }
  }
};

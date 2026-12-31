import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryRunDb, DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { queueDelistRun, startDelivery } from '../deliveries/deliveryJob';
import { takesLiveData } from '../deliveries/deliveryFollows';
import { liveScheduleName } from '../liveDeliveries/liveDeliverySchedule';
import {
  loadRelease,
  type PlannedRelease,
  publicationTime,
  saveRelease
} from '../releases/releaseStore';

/** Whether what asked for the run still does: the schedule of the target may be paused or gone. */
const stillWanted = async (
  db: DatabaseAdapter,
  targetId: string,
  { trigger_kind }: Pick<DeliveryRunDb, 'trigger_kind'>
) => {
  if (trigger_kind !== 'schedule') return true;
  const live = await db.liveDeliveries.getDeliveryOfTarget(targetId);
  const schedule = live && (await db.jobs.getScheduleByName(liveScheduleName(live.id)));
  return schedule?.enabled === true;
};

/** The targets that were to be sent live data while the channel was paused. */
const heldTargets = async (db: DatabaseAdapter, workspace: string, channel: string) => {
  const runs = new Map(
    (await db.deliveries.heldRuns(workspace, channel)).map(run => [run.target_id, run])
  );
  const held: DeliveryTargetDb[] = [];
  for (const target of await db.deliveries.listTargets(workspace, channel)) {
    const run = runs.get(target.id);
    if (run === undefined || !target.enabled || !takesLiveData(target)) continue;
    if (await stillWanted(db, target.id, run)) held.push(target);
  }
  return held;
};

/** The releases whose time has come, but not for this channel, oldest first. */
const heldReleases = async (db: DatabaseAdapter, workspace: string, channel: string) => {
  const held = new Map<string, PlannedRelease>();
  for (const { release_id } of await db.releases.unsentPublications(workspace, channel)) {
    const loaded = held.has(release_id) ? null : await loadRelease(db, workspace, release_id);
    const waits = loaded?.parts.some(
      ({ row, plan }) =>
        row.channel_code === channel &&
        (plan.state === 'scheduled' || plan.state === 'publishing') &&
        publicationTime(plan).getTime() <= Date.now() &&
        plan.targets.some(target => target.status === 'pending')
    );
    if (loaded && waits) held.set(release_id, loaded);
  }
  return [...held.values()];
};

/** How much a channel holds back; nothing while it is not paused. */
export const waitingOf = async (db: DatabaseAdapter, workspace: string, channel: string) => {
  let removals = 0;
  for (const target of await db.deliveries.listTargets(workspace, channel)) {
    if (target.enabled) removals += (await db.listings.pending(workspace, target.id)).length;
  }
  return {
    deliveries: (await heldTargets(db, workspace, channel)).length,
    releases: (await heldReleases(db, workspace, channel)).length,
    removals
  };
};

/**
 * Lets the channel send again, and sends what was held back: live data as it is now, then what is to
 * be taken off, and then its releases. Returns false when it was not paused. To be used in a
 * transaction, whose first lock is that of the channel.
 */
export const resumeChannel = async (
  tx: DatabaseAdapter,
  workspace: string,
  channel: string,
  user: string
) => {
  if (!(await tx.locales.setChannelPause(workspace, channel, null))) return false;
  for (const { id } of await heldTargets(tx, workspace, channel)) {
    const target = await tx.deliveries.getTarget(workspace, channel, id, true);
    // One that was underway as the channel was paused is still not over
    if (!target?.enabled || (await tx.deliveries.hasActiveRun(id))) continue;
    // The audit log may have been purged since it was last compared
    const baseline = target.send === 'changes' ? await tx.deliveries.getBaseline(id) : null;
    if (baseline !== null) await tx.deliveries.saveBaseline({ ...baseline, position: null });
    await startDelivery(tx, target, user);
  }
  for (const target of await tx.deliveries.listTargets(workspace, channel)) {
    await queueDelistRun(tx, target, user);
  }
  // A second apart, so that the oldest reaches a target they share first
  const now = Date.now();
  for (const [index, { release }] of (await heldReleases(tx, workspace, channel)).entries()) {
    await saveRelease(tx, release, { due: new Date(now + index * 1000), parts: [] });
  }
  return true;
};

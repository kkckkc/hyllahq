import type { LiveRunReason, LiveRunStatus } from '@hyllahq/api-types/liveDeliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryRunDb } from '../deliveries/db/deliveriesDatabase';
import type { LiveRunDb, LiveTargetRunDb } from './db/liveDeliveriesDatabase';
import { notifyLiveRun } from './liveDeliveryNotifications';

export const isUnderway = ({ status }: DeliveryRunDb) =>
  status === 'queued' || status === 'running';

/** How a run went as a whole, once every target is done. */
export const liveStatusOf = (runs: readonly DeliveryRunDb[]): LiveRunStatus => {
  const failed = runs.filter(run => run.status === 'failed').length;
  if (failed > 0) return failed === runs.length ? 'failed' : 'partial';
  return runs.some(run => run.reason === null) ? 'sent' : 'skipped';
};

/**
 * What has to be the same for a run to be no news after the one before: how it went, which targets
 * failed and why, and why nothing was sent.
 */
export const outcomeOf = (
  status: LiveRunStatus,
  reason: LiveRunReason | null,
  runs: readonly DeliveryRunDb[]
) =>
  JSON.stringify([
    status,
    reason,
    runs
      .filter(run => run.status === 'failed')
      .map(run => [run.target_id, run.reason])
      .sort(),
    status === 'skipped' ? [...new Set(runs.map(run => run.reason))].sort() : []
  ]);

/** Saves how a run of a live delivery ended, and tells who should know when that is news. */
export const finishLiveRun = async (
  tx: DatabaseAdapter,
  run: LiveRunDb,
  targets: readonly LiveTargetRunDb[],
  reason: LiveRunReason | null = null,
  failed = reason !== null && reason !== 'disabled'
) => {
  const delivery = await tx.liveDeliveries.getDelivery(run.live_delivery_id);
  if (delivery === null) return;
  const runs = targets.map(target => target.run);
  const status = failed ? 'failed' : liveStatusOf(runs);
  const outcome = outcomeOf(status, reason, runs);
  const finished: LiveRunDb = { ...run, status, reason, outcome, finished_at: new Date() };
  await tx.liveDeliveries.updateRun(finished);
  const previous = await tx.liveDeliveries.previousRun(run);
  if (previous?.outcome !== outcome) await notifyLiveRun(tx, delivery, finished, targets);
};

/** Ends the run of a live delivery once none of its targets is underway. Call it in a transaction. */
export const settleLiveRun = async (tx: DatabaseAdapter, id: string | null) => {
  if (id === null) return;
  const run = await tx.liveDeliveries.getRunForUpdate(id);
  if (run === null || run.finished_at !== null) return;
  const targets = await tx.liveDeliveries.targetRuns([id]);
  if (targets.some(target => isUnderway(target.run))) return;
  await finishLiveRun(tx, run, targets);
};

/** Ends the runs whose deliveries were cancelled or lost with their worker. */
export const settleLostRuns = async (db: DatabaseAdapter, liveDeliveryId: string) => {
  for (const { id } of await db.liveDeliveries.unfinishedRuns(liveDeliveryId)) {
    await db.core.transaction(async tx => {
      for (const { run } of await tx.liveDeliveries.targetRuns([id])) {
        if (!isUnderway(run)) continue;
        const job = run.job_run_id === null ? null : await tx.jobs.getRun(run.job_run_id);
        if (job?.status === 'queued' || job?.status === 'running') continue;
        await tx.deliveries.updateRun({
          ...run,
          status: 'failed',
          error:
            job?.status === 'cancelled' ? 'The delivery was cancelled' : 'The delivery was lost',
          finished_at: new Date()
        });
      }
      await settleLiveRun(tx, id);
    });
  }
};

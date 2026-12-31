import { randomUUID } from 'node:crypto';
import { LIVE_DELIVERY_JOB_TYPE } from '@hyllahq/api-types/liveDelivery';
import type { DatabaseAdapter } from '../../db/database';
import { deliveryJobType } from '../deliveries/deliveryJob';
import { newDeliveryRun } from '../deliveries/newDeliveryRun';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { publisherAccess } from '../workspacePublications/publicationAccess';
import type { LiveDeliveryDb, LiveRunDb } from './db/liveDeliveriesDatabase';
import { type LivePayload, livePayloadSchema } from './dueFull';
import {
  deleteLiveSchedule,
  fullSchedule,
  fullScheduleName,
  liveScheduleName,
  setLiveEnabled
} from './liveDeliverySchedule';
import { finishLiveRun, settleLiveRun, settleLostRuns } from './liveRun';

const newLiveRun = (live_delivery_id: string, job_run_id: string, at: Date): LiveRunDb => ({
  id: randomUUID(),
  live_delivery_id,
  job_run_id,
  status: 'running',
  reason: null,
  outcome: null,
  created_at: at,
  finished_at: null
});

/** Stops the schedules until somebody who may publish resumes it. */
const pause = async (tx: DatabaseAdapter, delivery: LiveDeliveryDb) => {
  await setLiveEnabled(tx, delivery.id, false);
  await tx.liveDeliveries.updateDelivery({ ...delivery, pause_reason: 'owner_access' });
};

/** Whether a full delivery came due at the same time or later, which has all that changed. */
const yieldsToFull = async (tx: DatabaseAdapter, id: string, jobRunId: string) => {
  const schedule = await fullSchedule(tx, id);
  if (!schedule?.enabled) return false;
  const { items } = await tx.jobs.listRuns({ scheduleId: schedule.id, limit: 1, offset: 0 });
  const [latest] = items;
  const own = await tx.jobs.getRun(jobRunId);
  if (latest === undefined || own === null) return false;
  // Schedules that are due together get their runs at the same time
  return (
    latest.status === 'queued' ||
    latest.status === 'running' ||
    latest.created_at.getTime() >= own.created_at.getTime()
  );
};

/**
 * Queues a delivery to the target, as a job of its own. A full one that finds another underway is
 * left for when that one ends, and is no run until then.
 */
const startTarget = async (
  tx: DatabaseAdapter,
  delivery: LiveDeliveryDb,
  { full: asksFull = false, waited = false }: LivePayload,
  run: LiveRunDb
) => {
  const { id, workspace_id, owner_id } = delivery;
  // Another run has sent it since
  if (waited && !delivery.full_due) return;
  if (!asksFull && (await yieldsToFull(tx, id, run.job_run_id))) return;
  const found = await tx.liveDeliveries.getTarget(id);
  // The channel before its target, so that two transactions never wait for each other
  const paused =
    found !== null && (await tx.locales.isChannelPaused(workspace_id, found.channel_code));
  const target =
    found && (await tx.deliveries.getTarget(workspace_id, found.channel_code, found.id, true));
  const sendsChanges = target?.send === 'changes';
  if (asksFull && target !== null && !sendsChanges) return;
  const full = sendsChanges && (asksFull || delivery.full_due);
  // An update of the fast path is over soon, and the delivery waits for it
  const underway = target !== null && (await tx.deliveries.hasActiveRun(target.id, false));
  if (full && target?.enabled && !paused && underway) {
    if (!delivery.full_due) await tx.liveDeliveries.updateDelivery({ ...delivery, full_due: true });
    return;
  }
  if (!(await tx.liveDeliveries.createRun(run))) return;
  if ((await publisherAccess(tx, workspace_id, owner_id)) === null) {
    await pause(tx, delivery);
    return finishLiveRun(tx, run, [], 'owner_access');
  }
  if (found === null) return finishLiveRun(tx, run, [], 'no_targets');
  if (!target?.enabled) return finishLiveRun(tx, run, [], 'disabled');
  if (full) {
    // Until it has arrived, every delivery is a full one, also the one that resuming a channel starts
    await tx.deliveries.deleteBaseline(target.id);
    if (delivery.full_due) await tx.liveDeliveries.updateDelivery({ ...delivery, full_due: false });
  }
  const started = {
    target_id: target.id,
    trigger_kind: 'schedule',
    live_run_id: run.id,
    content: sendsChanges ? (full ? 'full' : 'changes') : null
  } as const;
  const skipped = paused ? 'paused' : underway ? 'in_progress' : null;
  if (skipped !== null) {
    await tx.deliveries.createRun(
      newDeliveryRun({
        ...started,
        job_run_id: null,
        status: 'succeeded',
        reason: skipped,
        finished_at: new Date()
      })
    );
    return settleLiveRun(tx, run.id);
  }
  // Nobody started it, so that a failure is only told as one of the schedule
  const job = await enqueueJob(
    tx,
    deliveryJobType,
    { target_id: target.id },
    { workspaceId: workspace_id }
  );
  await tx.deliveries.createRun(newDeliveryRun({ ...started, job_run_id: job.id }));
};

/** Saves the last run if it was given up without a word, as when its worker went away. */
const recordLost = async (db: DatabaseAdapter, delivery: LiveDeliveryDb) => {
  for (const name of [liveScheduleName(delivery.id), fullScheduleName(delivery.id)]) {
    const schedule = await db.jobs.getScheduleByName(name);
    if (schedule === null) continue;
    const { items } = await db.jobs.listRuns({
      scheduleId: schedule.id,
      status: 'failed',
      limit: 1,
      offset: 0
    });
    const [lost] = items;
    if (lost !== undefined) await recordFailed(db, delivery.id, lost.id, lost.created_at);
  }
};

const recordFailed = async (db: DatabaseAdapter, id: string, jobRunId: string, at: Date) => {
  if ((await db.liveDeliveries.getRunByJob(jobRunId)) !== null) return;
  await db.core.transaction(async tx => {
    const run = newLiveRun(id, jobRunId, at);
    if (await tx.liveDeliveries.createRun(run)) await finishLiveRun(tx, run, [], 'error');
  });
};

/** Starts a delivery to a target that is kept up to date. The run is settled as it ends. */
export const createLiveDeliveryJob = (db: DatabaseAdapter): JobDefinition<LivePayload> => ({
  type: LIVE_DELIVERY_JOB_TYPE,
  payloadSchema: livePayloadSchema,
  handler: async ({ runId, payload, signal, commitChunk }) => {
    const id = payload.live_delivery_id;
    const delivery = await db.liveDeliveries.getDelivery(id);
    // Its target can be deleted with the channel, which knows of neither
    if (delivery === null || (await db.liveDeliveries.getTarget(id)) === null) {
      await db.core.transaction(async tx => {
        await deleteLiveSchedule(tx, id);
        await tx.liveDeliveries.deleteDelivery(id);
      });
      return { status: 'gone' };
    }
    if ((await db.liveDeliveries.getRunByJob(runId)) === null) {
      await recordLost(db, delivery);
      await settleLostRuns(db, id);
      await commitChunk(async tx => {
        if ((await tx.jobs.getRunForUpdate(runId))?.cancel_requested_at != null) {
          throw new CancelledJobError();
        }
        signal.throwIfAborted();
        const current = await tx.liveDeliveries.getDeliveryForUpdate(id);
        if (current === null)
          throw new PermanentJobError('The target is no longer kept up to date');
        const run = newLiveRun(id, runId, new Date());
        await startTarget(tx, current, payload, run);
        return { checkpoint: run.id, done: 1, total: 1 };
      });
    }
    const run = await db.liveDeliveries.getRunByJob(runId);
    // Saved already, and failing the job makes it show among the failed ones
    if (run?.reason === 'owner_access') {
      throw new PermanentJobError(`The run failed: ${run.reason}`);
    }
    return { live_run_id: run?.id };
  },
  onFailed: async run => {
    const { live_delivery_id: id } = livePayloadSchema.parse(run.payload);
    if ((await db.liveDeliveries.getDelivery(id)) === null) return;
    await recordFailed(db, id, run.id, run.created_at);
  }
});

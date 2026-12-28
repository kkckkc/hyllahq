import { randomUUID } from 'node:crypto';
import { LIVE_DELIVERY_JOB_TYPE } from '@hyllahq/api-types/liveDeliveriesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { deliveryJobType } from '../deliveries/deliveryJob';
import { newDeliveryRun } from '../deliveries/newDeliveryRun';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { setScheduleEnabled } from '../jobs/scheduling';
import { publisherAccess } from '../workspacePublications/publicationAccess';
import type { LiveDeliveryDb, LiveRunDb } from './db/liveDeliveriesDatabase';
import { deleteLiveSchedule, liveScheduleName } from './liveDeliverySchedule';
import { finishLiveRun, settleLiveRun, settleLostRuns } from './liveRun';

const payloadSchema = z.object({ live_delivery_id: z.string() });
type Payload = z.infer<typeof payloadSchema>;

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

/** Stops the schedule until somebody puts right what is wrong. */
const pause = async (
  tx: DatabaseAdapter,
  delivery: LiveDeliveryDb,
  pause_reason: NonNullable<LiveDeliveryDb['pause_reason']>
) => {
  const schedule = await tx.jobs.getScheduleByName(liveScheduleName(delivery.id));
  if (schedule !== null) await setScheduleEnabled(tx, schedule.id, false);
  await tx.liveDeliveries.updateDelivery({ ...delivery, pause_reason });
};

/** Queues a delivery to every target, each a job of its own, so that none waits for another. */
const startTargets = async (tx: DatabaseAdapter, delivery: LiveDeliveryDb, run: LiveRunDb) => {
  const { id, workspace_id, owner_id } = delivery;
  if ((await publisherAccess(tx, workspace_id, owner_id)) === null) {
    await pause(tx, delivery, 'owner_access');
    return finishLiveRun(tx, run, [], 'owner_access');
  }
  const targets = await tx.liveDeliveries.listTargets(id);
  if (targets.length === 0) {
    await pause(tx, delivery, 'no_targets');
    return finishLiveRun(tx, run, [], 'no_targets');
  }
  if (!targets.some(target => target.enabled)) return finishLiveRun(tx, run, [], 'disabled');
  // In a set order, channels before their targets, so that two transactions never wait for each other
  const inOrder = targets.toSorted(
    (a, b) =>
      Number(a.channel_code > b.channel_code) - Number(a.channel_code < b.channel_code) ||
      (a.id < b.id ? -1 : 1)
  );
  const paused = new Set<string>();
  for (const code of new Set(inOrder.map(target => target.channel_code))) {
    if (await tx.locales.isChannelPaused(workspace_id, code)) paused.add(code);
  }
  for (const { id: targetId, channel_code } of inOrder) {
    const target = await tx.deliveries.getTarget(workspace_id, channel_code, targetId, true);
    if (!target?.enabled) continue;
    const started = { target_id: targetId, trigger_kind: 'schedule', live_run_id: run.id } as const;
    // An update of the fast path is over soon, and the delivery waits for it
    const skipped = paused.has(channel_code)
      ? 'paused'
      : (await tx.deliveries.hasActiveRun(targetId, false))
        ? 'in_progress'
        : null;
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
      continue;
    }
    // Nobody started it, so that a failure is only told as one of the live delivery
    const job = await enqueueJob(
      tx,
      deliveryJobType,
      { target_id: targetId },
      { workspaceId: workspace_id }
    );
    await tx.deliveries.createRun(newDeliveryRun({ ...started, job_run_id: job.id }));
  }
  return settleLiveRun(tx, run.id);
};

/** Saves the last run if it was given up without a word, as when its worker went away. */
const recordLost = async (db: DatabaseAdapter, delivery: LiveDeliveryDb) => {
  const schedule = await db.jobs.getScheduleByName(liveScheduleName(delivery.id));
  if (schedule === null) return;
  const { items } = await db.jobs.listRuns({
    scheduleId: schedule.id,
    status: 'failed',
    limit: 1,
    offset: 0
  });
  const [lost] = items;
  if (lost === undefined) return;
  await recordFailed(db, delivery.id, lost.id, lost.created_at);
};

const recordFailed = async (db: DatabaseAdapter, id: string, jobRunId: string, at: Date) => {
  if ((await db.liveDeliveries.getRunByJob(jobRunId)) !== null) return;
  await db.core.transaction(async tx => {
    const run = newLiveRun(id, jobRunId, at);
    if (await tx.liveDeliveries.createRun(run)) await finishLiveRun(tx, run, [], 'error');
  });
};

/** Starts a delivery to each target of a live delivery. The last one to end settles the run. */
export const createLiveDeliveryJob = (db: DatabaseAdapter): JobDefinition<Payload> => ({
  type: LIVE_DELIVERY_JOB_TYPE,
  payloadSchema,
  handler: async ({ runId, payload, signal, commitChunk }) => {
    const id = payload.live_delivery_id;
    const delivery = await db.liveDeliveries.getDelivery(id);
    if (delivery === null) {
      await db.core.transaction(tx => deleteLiveSchedule(tx, id));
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
        if (current === null) throw new PermanentJobError('The live delivery was deleted');
        const run = newLiveRun(id, runId, new Date());
        if (await tx.liveDeliveries.createRun(run)) await startTargets(tx, current, run);
        return { checkpoint: run.id, done: 1, total: 1 };
      });
    }
    const run = await db.liveDeliveries.getRunByJob(runId);
    // Saved already, and failing the job makes it show among the failed ones
    if (run?.reason === 'owner_access' || run?.reason === 'no_targets') {
      throw new PermanentJobError(`The run failed: ${run.reason}`);
    }
    return { live_run_id: run?.id };
  },
  onFailed: async run => {
    const { live_delivery_id: id } = payloadSchema.parse(run.payload);
    if ((await db.liveDeliveries.getDelivery(id)) === null) return;
    await recordFailed(db, id, run.id, run.created_at);
  }
});

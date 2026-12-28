import type { DatabaseAdapter } from '../../../db/database';
import { type JobContext, LeaseLostError } from '../../jobs/jobDefinition';
import { heldState } from '../../releases/targetPlan';
import type { DeliveryRunDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { messageOf } from '../deliverySending';
import { newDeliveryRun } from '../newDeliveryRun';
import type { MerchantClient } from './merchantApiClient';
import {
  buildMerchantProducts,
  RENEW_AFTER_MS,
  saveMerchantItems,
  sendMerchantProducts
} from './merchantDelivery';

/** The products sent again in one run; the next one goes on with the others. */
const MAX_PRODUCTS = 500;

/** Ends the renewal that an earlier attempt of the job left underway, which keeps others waiting. */
export const endRenewal = async (db: DatabaseAdapter, jobRunId: string) => {
  const run = await db.deliveries.getRunByJobRun(jobRunId);
  if (run?.status !== 'running') return;
  await db.deliveries.updateRun({
    ...run,
    status: 'failed',
    error: 'The renewal was interrupted',
    finished_at: new Date()
  });
};

/**
 * Sends products that a release put in Merchant Center again before Google drops them, as they are
 * held: with what the release froze. Live deliveries renew their own. What is renewed at a time is
 * of one release, and shows as a delivery of it. Returns how many products Google took.
 */
export const renewMerchantProducts = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  client: MerchantClient,
  publicAppUrl: string | undefined,
  context: Pick<JobContext<unknown>, 'commitChunk' | 'runId' | 'signal'>
) => {
  if (target.follows !== 'releases') return 0;
  const { workspace_id: workspace, channel_code: channel } = target;
  const start = () =>
    db.core.transaction(async tx => {
      if (await tx.locales.isChannelPaused(workspace, channel)) return null;
      const current = await tx.deliveries.getTarget(workspace, channel, target.id, true);
      if (!current?.enabled || current.updated_at.getTime() !== target.updated_at.getTime()) {
        return null;
      }
      if (await tx.deliveries.hasActiveRun(target.id)) return null;
      // One run is kept for each job run
      if ((await tx.deliveries.getRunByJobRun(context.runId)) !== null) return null;
      const held = new Map(
        (await heldState(tx, target)).held.map(listing => [listing.entity_id, listing])
      );
      const due = (await tx.deliveries.listMerchantItems(target.id))
        .filter(
          item =>
            item.status !== 'deleted' &&
            held.has(item.entity_id) &&
            item.sent_at.getTime() < Date.now() - RENEW_AFTER_MS
        )
        .toSorted((a, b) => a.sent_at.getTime() - b.sent_at.getTime());
      if (due.length === 0) return null;
      const release = held.get(due[0]!.entity_id)!.release_id;
      const items = due
        .filter(item => held.get(item.entity_id)!.release_id === release)
        .slice(0, MAX_PRODUCTS);
      const at = new Date();
      const run: DeliveryRunDb = newDeliveryRun({
        target_id: target.id,
        release_id: release,
        job_run_id: context.runId,
        trigger_kind: 'schedule',
        status: 'running',
        created_at: at,
        started_at: at
      });
      await tx.deliveries.createRun(run);
      return { run, items, rows: items.map(item => held.get(item.entity_id)!.row) };
    });
  const started = await start();
  if (started === null) return 0;
  const { run, items, rows } = started;
  try {
    const built = buildMerchantProducts(target, rows, publicAppUrl);
    const sent = await sendMerchantProducts(client, built.products, () => {
      context.signal.throwIfAborted();
      return context.commitChunk(async () => ({ checkpoint: null, done: 0 }));
    });
    const rejections = [...built.rejections, ...sent.rejections];
    await context.commitChunk(async tx => {
      const runs = new Map(items.map(item => [item.entity_id, item.run_id]));
      // What Google finds later is still about the delivery of the release
      for (const [runId, products] of Map.groupBy(
        sent.held,
        ({ entity }) => runs.get(entity.entity_id)!
      )) {
        await saveMerchantItems(tx, target, runId, products);
      }
      const taken = new Set(sent.held.map(({ entity }) => entity.entity_id));
      // Those refused are tried again in as long, and not every time the job runs
      for (const item of items.filter(({ entity_id }) => !taken.has(entity_id))) {
        await tx.deliveries.saveMerchantItem({ ...item, sent_at: new Date() });
      }
      await tx.deliveries.replaceRejections(run.id, rejections);
      await tx.deliveries.updateRun({
        ...run,
        status: 'succeeded',
        records: sent.records,
        bytes: sent.bytes,
        rejected_records: new Set(rejections.map(item => item.entity_id)).size,
        validation_reach: rejections.length > 0 ? target.reach : null,
        finished_at: new Date()
      });
      return { checkpoint: null, done: 0 };
    });
    return sent.records;
  } catch (error) {
    if (error instanceof LeaseLostError || context.signal.aborted) throw error;
    await db.deliveries.updateRun({
      ...run,
      status: 'failed',
      error: messageOf(error),
      finished_at: new Date()
    });
    // How the products stand was asked all the same; the next run of the job tries again
    return 0;
  }
};

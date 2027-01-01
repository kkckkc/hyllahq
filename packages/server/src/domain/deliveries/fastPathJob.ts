import { isDeepStrictEqual } from 'node:util';
import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  FAST_PATH_JOB_TYPE,
  supportsFastPath
} from '@hyllahq/api-types/deliveriesContract';
import { z } from 'zod';
import { changedRoots } from './changedProducts';
import { heldInCurrentNames } from './fieldRenames';
import type { DatabaseAdapter } from '../../db/database';
import { exportChannel } from '../channels/channelExport';
import { type FieldNames, loadFieldNames, NO_FIELD_NAMES } from '../channels/fieldNames';
import { type JobDefinition, LeaseLostError } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { reachAtStart } from '../transfers/runAuthority';
import { runAccess } from '../transfers/transferSupport';
import { planAmazonOffers, sendAmazonOffers } from './amazon/amazonOffers';
import { createSpApiClient } from './amazon/spApiClient';
import type { DeliveryBaselineDb, DeliveryRunDb } from './db/deliveriesDatabase';
import { queueDelistRun } from './deliveryJob';
import { NO_LOCAL_FOLDER_MESSAGE } from './deliveryConfig';
import { newDeliveryRun } from './newDeliveryRun';
import { buildUpdateFile } from './deliveryOutput';
import {
  defaultSenders,
  type DeliveryEnvironment,
  type DeliverySenders,
  failDeliveryRun,
  isPermanent,
  messageOf,
  prepareSend,
  secretOf,
  sendFiles
} from './deliverySending';
import { linkFieldsOf } from '../channels/exportLinks';
import { templateFields } from './columnTemplate';
import { exportOptionsOf } from './linkValues';
import { staleLinkRoots } from './staleLinks';
import type { ExportedEntity } from '../variants/flattenExport';
import { validateDelivery } from './deliveryValidation';
import {
  fastPathRules,
  isAutomaticFile,
  layoutOf,
  planFastPath,
  withFastValues
} from './fastPathPlan';

/**
 * The Amazon listings patched in one run, at 5 a second. The next run goes on with the others, so
 * that a full delivery does not wait long.
 */
const MAX_AMAZON_LISTINGS = 500;

const payloadSchema = z.object({ target_id: z.string() });

/**
 * Sends a target the values of its fast path, such as price and stock, that are no longer as it was
 * last sent them. Only records it holds are updated: new ones come with a full delivery. Nothing
 * changed leaves no delivery run. What fails to be sent is found again by the next run.
 */
export const createFastPathJob = (
  db: DatabaseAdapter,
  env: DeliveryEnvironment,
  senders: DeliverySenders = defaultSenders,
  maxAmazonListings = MAX_AMAZON_LISTINGS
): JobDefinition<z.infer<typeof payloadSchema>> => ({
  type: FAST_PATH_JOB_TYPE,
  payloadSchema,
  maxAttempts: 1,
  handler: async context => {
    const target = await db.deliveries.getTargetById(context.payload.target_id);
    if (target === null) throw new PermanentJobError('The delivery target is gone');
    const { workspace_id: workspaceId, fast_path: fastPath, method, format } = target;
    if (!target.enabled || fastPath === null) return { skipped: 'The fast path is off' };
    if (
      !supportsFastPath(method, format) ||
      method === 'file' ||
      method === 'google_merchant' ||
      (method === 'amazon' ? target.amazon === null : format !== 'json' && format !== 'csv')
    ) {
      throw new PermanentJobError('The target does not take a fast path');
    }
    // Not a failed delivery, which there would be one of every few minutes
    if (method === 'local' && env.devDeliveryDir === undefined) {
      return { skipped: NO_LOCAL_FOLDER_MESSAGE };
    }
    const paused = { skipped: 'The channel is paused' };
    // What changes meanwhile is found once it is resumed
    if (await db.locales.isChannelPaused(workspaceId, target.channel_code)) return paused;
    const baseline = await db.deliveries.getBaseline(target.id);
    if (baseline === null || baseline.layout !== layoutOf(target)) {
      return { skipped: 'The target waits for a full delivery' };
    }
    const underway = { skipped: 'The target changed, was paused or has a delivery underway' };
    if (await db.deliveries.hasActiveRun(target.id)) return underway;
    // Read before the values, so that what changes meanwhile is looked at again
    const head = await db.events.headSequence(workspaceId);
    /** The fields that hold links, of which the names and URLs change without the records changing. */
    const linkFields = async () => {
      if (target.amazon !== null) return [];
      const known = await db.locales.getChannel(workspaceId, target.channel_code);
      if (known === null) return [];
      const attributes = await db.attributes.listAttributes(workspaceId, true);
      const all = linkFieldsOf({
        channel: known,
        attributes: new Map(attributes.map(attribute => [attribute.id, attribute]))
      });
      return fastPath.fields.filter(field => all.has(field));
    };
    const linked = await linkFields();
    if (baseline.position === head && linked.length === 0) return { records: 0 };

    /** Locks the target, and tells whether it is as it was when its values were compared. */
    const isCurrent = async (tx: DatabaseAdapter) => {
      const current = await tx.deliveries.getTarget(
        workspaceId,
        target.channel_code,
        target.id,
        true
      );
      return (
        current?.enabled === true &&
        isDeepStrictEqual(current.fast_path, fastPath) &&
        isDeepStrictEqual(await tx.deliveries.getBaseline(target.id), baseline)
      );
    };
    const moved: DeliveryBaselineDb = { ...baseline, position: head };
    /** Starts a run, unless another delivery came first. */
    const start = async () => {
      const at = new Date();
      const run = newDeliveryRun({
        target_id: target.id,
        job_run_id: context.runId,
        trigger_kind: 'schedule',
        fast_path: true,
        history_sequence: head,
        status: 'running',
        created_at: at,
        started_at: at
      });
      return db.core.transaction(async tx => {
        if (await tx.locales.isChannelPaused(workspaceId, target.channel_code)) return null;
        if (!(await isCurrent(tx)) || (await tx.deliveries.hasActiveRun(target.id))) return null;
        await tx.deliveries.createRun(run);
        return run;
      });
    };
    const finish = (
      run: DeliveryRunDb,
      outcome: Partial<DeliveryRunDb>,
      store?: (tx: DatabaseAdapter) => Promise<void>,
      /** Whether nothing that changed is left for the next run. */
      isComplete = true
    ) =>
      context.commitChunk(async tx => {
        // Locks the channel, the target and then its run, as full deliveries do
        await tx.locales.isChannelPaused(workspaceId, target.channel_code);
        const current = await isCurrent(tx);
        await store?.(tx);
        if (store !== undefined && current && isComplete) await tx.deliveries.saveBaseline(moved);
        await tx.deliveries.updateRun({ ...run, ...outcome, finished_at: new Date() });
        // What was archived meanwhile follows the update
        if (outcome.status === 'succeeded') {
          await queueDelistRun(tx, target, target.owner_user_id);
        }
        return { checkpoint: null, done: 0 };
      });

    const fail = async (run: DeliveryRunDb | null, error: unknown): Promise<never> => {
      if (error instanceof LeaseLostError || context.signal.aborted) throw error;
      const message = messageOf(error);
      const failed = run ?? (await start());
      if (failed !== null) await finish(failed, { status: 'failed', error: message });
      throw isPermanent(error) ? new PermanentJobError(message) : new Error(message);
    };

    const compare = async () => {
      const { access } = await runAccess(db, workspaceId, target.owner_user_id, {
        reach: target.reach,
        token_grant: null
      });
      const channel = await db.locales.getChannel(workspaceId, target.channel_code);
      if (channel === null) throw new PermanentJobError('The channel is gone');
      const stored = await db.listings.listed(target.id);
      const listed = heldInCurrentNames(target, stored);
      const edited =
        baseline.position === null
          ? undefined
          : await changedRoots(db, workspaceId, baseline.position, head, context.signal);
      const roots =
        edited === undefined || linked.length === 0
          ? edited
          : [
              ...new Set([
                ...edited,
                ...(await staleLinkRoots(db, target, channel, access, linked))
              ])
            ];
      const exported =
        listed.length === 0 || roots?.length === 0
          ? []
          : (
              await exportChannel(db, channel, target.locale, access, roots, {
                ...(target.amazon === null ? exportOptionsOf(target) : {}),
                // Only the fields of the fast path are sent
                assets: false
              })
            ).map(({ failed_checks: _failed, ...entity }): ExportedEntity => entity);
      const offers =
        target.amazon === null || exported.length === 0
          ? []
          : planAmazonOffers(
              exported,
              listed,
              await db.deliveries.listAmazonItems(target.id),
              target.amazon,
              fastPath
            );
      const changed =
        target.amazon === null
          ? // Without a layout it is sent the names too, so a value is to be sent under a new one
            planFastPath(
              exported,
              target.output_template === null ? stored : listed,
              fastPath,
              templateFields(target.output_template)
            )
          : offers.map(offer => offer.entity);
      const names: FieldNames = isAutomaticFile(target)
        ? await loadFieldNames(db, channel)
        : NO_FIELD_NAMES;
      const byId = new Map(listed.map(listing => [listing.entity_id, listing]));
      /** The record as the target holds it once it has the update. */
      const wholeOf = (entity: ExportedEntity) => {
        const listing = byId.get(entity.entity_id);
        return listing === undefined ? entity : withFastValues(listing.row, entity, fastPath);
      };
      return {
        access,
        names,
        wholeOf,
        listed: byId,
        changed,
        offers,
        // A record the target already holds gets its price and stock, also while it fails a check
        ...validateDelivery(
          changed,
          fastPathRules(target.validation_rules, fastPath, target.output_template),
          target.output_template,
          wholeOf
        )
      };
    };
    const {
      access,
      names,
      wholeOf,
      listed,
      changed,
      offers,
      accepted,
      rejections,
      rejectedRecords
    } = await compare().catch(error => fail(null, error));

    if (changed.length === 0) {
      await db.core.transaction(async tx => {
        if (await isCurrent(tx)) await tx.deliveries.saveBaseline(moved);
      });
      return { records: 0 };
    }

    const run = await start();
    if (run === null) return underway;
    const report = {
      rejected_records: rejectedRecords,
      validation_reach: rejectedRecords > 0 ? reachAtStart(access, 'export') : null
    };
    if (accepted.length === 0) {
      // They are compared again once they change, and not reported again until then
      await finish(run, { ...report, status: 'failed', error: DELIVERY_ALL_REJECTED_MESSAGE }, tx =>
        tx.deliveries.replaceRejections(run.id, rejections)
      );
      throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
    }
    if (method === 'amazon') {
      const passed = new Set(accepted);
      const due = offers.filter(offer => passed.has(offer.entity));
      const sent = await (async () => {
        const client = createSpApiClient({
          settings: target.amazon!,
          secret: secretOf(target, env),
          apiUrl: env.amazonApiUrl,
          signal: context.signal
        });
        return sendAmazonOffers(target, client, due.slice(0, maxAmazonListings), run.id, store =>
          context.commitChunk(async tx => {
            await store(tx);
            return { checkpoint: null, done: 0 };
          })
        );
      })().catch(error => fail(run, error));
      await finish(
        run,
        { ...report, status: 'succeeded', ...sent },
        tx => tx.deliveries.replaceRejections(run.id, rejections),
        due.length <= maxAmazonListings
      );
      return sent;
    }
    const file = buildUpdateFile(
      accepted,
      format as 'json' | 'csv',
      run.id,
      fastPath,
      target.output_template,
      names,
      env.publicAppUrl,
      wholeOf
    );
    let writtenPath: string | null;
    try {
      writtenPath = await sendFiles(senders, method, {
        target,
        secret: prepareSend(target, env),
        files: [file],
        runId: run.id,
        env,
        signal: context.signal
      });
    } catch (error) {
      return fail(run, error);
    }
    const bytes = file.bytes.byteLength;
    await finish(
      run,
      {
        ...report,
        status: 'succeeded',
        records: accepted.length,
        bytes,
        written_path: writtenPath
      },
      async tx => {
        await tx.deliveries.replaceRejections(run.id, rejections);
        // A record a release put there is still of that release
        const updated = accepted.map(entity => {
          const listing = listed.get(entity.entity_id)!;
          return { ...listing, row: wholeOf(entity) };
        });
        const at = new Date();
        for (const [release, rows] of Map.groupBy(updated, listing => listing.release_id)) {
          await tx.listings.record(workspaceId, target.id, rows, run.id, release, at);
        }
      }
    );
    return { records: accepted.length, bytes };
  },

  onFailed: jobRun => failDeliveryRun(db, jobRun)
});

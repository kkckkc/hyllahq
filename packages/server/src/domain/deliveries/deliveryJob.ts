import { isDeepStrictEqual } from 'node:util';
import { heldInCurrentNames, inCurrentNames } from './fieldRenames';
import type { PlannedTarget } from '../releases/db/releasesDatabase';
import { ETIM_ATTRIBUTE_CODE } from '@hyllahq/api-types/bmecatFeed';
import { holdWaitingReleases } from '../releases/staleReleases';
import { goneVariants, heldState, mergeHeld } from '../releases/targetPlan';
import {
  markRollbackSend,
  operationRow,
  recordRollbackDelivery
} from '../releases/rollbackHistory';
import { keepHeld, keptFields } from '../releases/keptFields';
import { keepUpdates } from '../releases/receiverCheck';
import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  DELIVERY_JOB_TYPE,
  type DeliveryFormat,
  type DeliverySkipReason,
  isFeedFormat,
  sendsAssets,
  supportsFastPath
} from '@hyllahq/api-types/deliveriesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { ListingDb } from '../listings/db/listingsDatabase';
import { exportChannel } from '../channels/channelExport';
import { loadFieldNames, NO_FIELD_NAMES } from '../channels/fieldNames';
import { enqueueJob } from '../jobs/enqueueJob';
import { loadLineage, recordListings } from '../listings/listingService';
import { type JobDefinition, LeaseLostError } from '../jobs/jobDefinition';
import { ContinueJobError, PermanentJobError } from '../jobs/jobRetry';
import { canReadReleases, captureAccess, mayApproveRelease } from '../releases/releaseAccess';
import { policyApplies, publicationOf, targetVersion } from '../releases/publicationPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import { runAccess } from '../transfers/transferSupport';
import { liveMatches, reasonOf } from '../liveDeliveries/liveCriteria';
import { startDueFull } from '../liveDeliveries/dueFull';
import { settleLiveRun } from '../liveDeliveries/liveRun';
import { reachAtStart } from '../transfers/runAuthority';
import type { DeliveryBaselineDb, DeliveryRunDb, DeliveryTargetDb } from './db/deliveriesDatabase';
import { prepareChanges, prepareFull } from './changesDelivery';
import { newDeliveryRun } from './newDeliveryRun';
import {
  buildChangesFile,
  buildDeliveryFile,
  type FeedContext,
  buildDelistFile,
  buildRollbackFile,
  type DeliveryFile
} from './deliveryOutput';
import { checkDelivery, type validateDelivery } from './deliveryValidation';
import {
  amazonSchemas,
  buildAmazonListings,
  deleteAmazonListings,
  frozenParent,
  prepareAmazonListings,
  sendAmazonListings,
  takenSkus
} from './amazon/amazonDelivery';
import { createSpApiClient } from './amazon/spApiClient';
import { createMerchantClient } from './merchant/merchantApiClient';
import {
  buildMerchantProducts,
  deleteMerchantProducts,
  markMerchantItemsDeleted,
  merchantItemsExpire,
  prepareMerchantProducts,
  rejectTakenOffers,
  saveMerchantItems,
  sendMerchantProducts,
  takenOfferIds
} from './merchant/merchantDelivery';
import { prepareGdsnDiscontinue, prepareGdsnSend, zipOf, type GdsnSend } from './gdsnDelivery';
import { DeliveryError } from './deliveryErrors';
import { MissingSourcesError, missingSourcesOf } from './missingSources';
import { storeDeliveryFile } from './senders/fileSender';
import {
  defaultSenders,
  defaultUploaders,
  type DeliveryEnvironment,
  type DeliverySenders,
  failDeliveryRun,
  isPermanent,
  messageOf,
  prepareSend,
  secretOf,
  sendFiles
} from './deliverySending';
import { syncMerchantStatusSchedule } from './deliveryScheduling';
import { assetsFolderOf } from './assetPaths';
import { uploadAssetFiles, withoutExpired } from './assetUpload';
import { forFolder, referredFiles, withoutAssets } from './assetValues';
import type { AssetFileReader } from '../assets/assetFileReader';
import type { AssetUploaders } from './senders/assetUploader';
import { exportOptionsOf, withoutLinks } from './linkValues';
import { isAutomaticFile, layoutOf } from './fastPathPlan';
import { holdsAll, sentFingerprint } from './unchanged';

export const deliveryPayloadSchema = z.object({
  target_id: z.string(),
  release_id: z.string().optional()
});
export type DeliveryPayload = z.infer<typeof deliveryPayloadSchema>;

/** What delivers to a target. Its delivery run is made together with the job run. */
export const deliveryJobType = {
  type: DELIVERY_JOB_TYPE,
  payloadSchema: deliveryPayloadSchema
};

/** Queues a full delivery to the target, which must have none underway. */
export const startDelivery = async (
  tx: DatabaseAdapter,
  target: DeliveryTargetDb,
  createdBy: string,
  { release_id: releaseId, ...given }: { release_id?: string | undefined; assets_only?: true } = {}
) => {
  const job = await enqueueJob(
    tx,
    deliveryJobType,
    { target_id: target.id, release_id: releaseId },
    { workspaceId: target.workspace_id, createdBy }
  );
  const run = newDeliveryRun({
    target_id: target.id,
    release_id: releaseId ?? null,
    job_run_id: job.id,
    trigger_kind: 'manual',
    ...given
  });
  await tx.deliveries.createRun(run);
  return run;
};

/**
 * Queues a delivery that takes the records off the target that are archived or no longer match the
 * criteria of its live delivery, when it holds any. A target
 * with a delivery underway gets it once that one succeeds.
 */
export const queueDelistRun = async (
  tx: DatabaseAdapter,
  target: DeliveryTargetDb,
  createdBy: string
) => {
  if (!target.enabled) return null;
  // What is to be taken off is still known when the channel is resumed
  if (await tx.locales.isChannelPaused(target.workspace_id, target.channel_code)) return null;
  if (await tx.deliveries.hasActiveRun(target.id)) return null;
  if ((await tx.listings.pending(target.workspace_id, target.id)).length === 0) return null;
  const job = await enqueueJob(
    tx,
    deliveryJobType,
    { target_id: target.id },
    { workspaceId: target.workspace_id, createdBy }
  );
  const run = newDeliveryRun({
    target_id: target.id,
    job_run_id: job.id,
    trigger_kind: 'manual',
    delist: true
  });
  await tx.deliveries.createRun(run);
  return run;
};

/** The ETIM feature each attribute made for an ETIM class fills, by the id of the attribute. */
const etimAttributesOf = async (db: DatabaseAdapter, workspaceId: string) =>
  new Map(
    (await db.attributes.listAttributes(workspaceId, false)).flatMap(attribute => {
      const match = ETIM_ATTRIBUTE_CODE.exec(attribute.code);
      return match
        ? [
            [
              attribute.id,
              {
                feature: match[1]!.toUpperCase(),
                part: (match[3] as 'from' | 'to' | undefined) ?? 'value'
              }
            ] as const
          ]
        : [];
    })
  );

/** What uploads the files of assets, for installations and tests. */
export type AssetFileOptions = {
  open?: AssetFileReader;
  uploaders?: AssetUploaders;
  /** How long one attempt goes on uploading before it leaves the rest to another. */
  budgetMs?: number;
};

/**
 * Delivers what a channel exports to the target: keeps it as a file, or sends it to the URL, the
 * bucket, the server or a local folder. It holds what the owner of the target can see within the reach stored with
 * it, narrowed by the criteria of the live delivery the target is in, and stops for good when the
 * owner is no longer active.
 */
export const createDeliveryJob = (
  db: DatabaseAdapter,
  env: DeliveryEnvironment,
  senders: DeliverySenders = defaultSenders,
  files: AssetFileOptions = {}
): JobDefinition<DeliveryPayload> => ({
  type: DELIVERY_JOB_TYPE,
  payloadSchema: deliveryPayloadSchema,
  handler: async context => {
    /** What a feed needs besides its records. */
    const feedContext = async (
      format: DeliveryFormat,
      workspaceId: string,
      title: string,
      locale: string
    ): Promise<FeedContext> => ({
      locale,
      title,
      publicAppUrl: env.publicAppUrl,
      ...(format === 'bmecat_xml' ? { etim: await etimAttributesOf(db, workspaceId) } : {})
    });
    const target = await db.deliveries.getTargetById(context.payload.target_id);
    if (target === null) throw new PermanentJobError('The delivery target is gone');

    const run = await db.deliveries.getRunByJobRun(context.runId);
    const releaseId = context.payload.release_id ?? null;
    const uploadUntil = Date.now() + (files.budgetMs ?? Number.POSITIVE_INFINITY);
    if (releaseId !== (run?.release_id ?? null)) {
      throw new PermanentJobError('The delivery no longer has its selected release');
    }
    if (run?.status === 'succeeded') return { records: run.records, bytes: run.bytes };
    if (run === null) throw new PermanentJobError('The delivery is gone');
    // It is over soon, and both would send what the other holds
    if (await db.deliveries.hasActiveRun(target.id, true)) {
      throw new Error('An update of the fast path is underway');
    }
    const folder = assetsFolderOf(target);
    // Goes on counting the files that earlier attempts uploaded
    const started: DeliveryRunDb = {
      ...run,
      assets_skipped: 0,
      assets_failed: 0,
      status: 'running',
      error: null,
      reason: null,
      rejected_records: 0,
      validation_reach: null,
      // The target may have been set to be sent everything each time since it was queued
      content: target.send === 'changes' ? run.content : null,
      started_at: new Date(),
      finished_at: null
    };
    let paused = false;
    await context.commitChunk(async tx => {
      paused = await tx.locales.isChannelPaused(target.workspace_id, target.channel_code);
      if (paused) {
        await tx.deliveries.updateRun({
          ...started,
          status: 'succeeded',
          reason: 'paused',
          started_at: null,
          finished_at: new Date()
        });
        await settleLiveRun(tx, started.live_run_id);
        await startDueFull(tx, target);
      } else await tx.deliveries.updateRun(started);
      return { checkpoint: context.checkpoint, done: 0 };
    });
    // Resuming the channel starts it again, or has its release do so
    if (paused) return { skipped: 'paused' };

    let rejections: ReturnType<typeof validateDelivery>['rejections'] = [];
    let validationReach: DeliveryRunDb['validation_reach'] = null;
    let rejectedRecords = 0;
    let delivered: ExportedEntity[] = [];
    let rollback: PlannedTarget['rollback'];
    /** The runs that failed to send the target the same release. */
    let tried: string[] | undefined;
    let delisted: string[] = [];
    /** Whether it only takes records off: a delisting, or a release that removes products. */
    let takesOff = run.delist;
    /** What a complete file made for a release no longer holds. */
    let dropped: string[] = [];
    /** Variants a release no longer has, for the delisting that follows to take off. */
    let gone: string[] = [];
    /** What of it a rollback of the release puts back. */
    let removed: string[] = [];
    // The change feed as it was before the export, so that changes made during it are found later,
    // and the version history position of what is sent
    let position: number | null = null;
    /** The live delivery the target is in, whose criteria hold for all live data it is sent. */
    const live =
      releaseId === null && !run.delist && !run.assets_only
        ? await db.liveDeliveries.getDeliveryOfTarget(target.id)
        : null;
    /** The products the criteria match; undefined when there are none, so that all are sent. */
    let matched: string[] | undefined;
    let contentHash: string | null = null;
    /** How the target was compared, to be kept if nothing else changed that meanwhile. */
    let compared: { before: DeliveryBaselineDb; after: DeliveryBaselineDb } | undefined;
    /** The product of what is sent, when that is known. */
    let sentRootOf: ((id: string) => string) | undefined;
    let removedRecords = 0;
    /** Set when a delivery is skipped before anything was sent. */
    let heldAsIs = false;
    const saveOutcome = async (
      result: Pick<DeliveryRunDb, 'status' | 'error' | 'records' | 'bytes'> &
        Partial<Pick<DeliveryRunDb, 'reason' | 'written_path'>>,
      store?: (tx: DatabaseAdapter) => Promise<string>,
      sent?: (tx: DatabaseAdapter) => Promise<void>
    ) => {
      await context.commitChunk(async tx => {
        // Locks the channel before the target, as what resumes it does
        await tx.locales.isChannelPaused(target.workspace_id, target.channel_code);
        const finishedAt = new Date();
        const fileId = store === undefined ? null : await store(tx);
        const reason = result.reason ?? null;
        if (result.status === 'succeeded' && compared !== undefined) {
          const { workspace_id, channel_code, id, updated_at } = target;
          const current = await tx.deliveries.getTarget(workspace_id, channel_code, id, true);
          if (
            current?.updated_at.getTime() === updated_at.getTime() &&
            isDeepStrictEqual(await tx.deliveries.getBaseline(id), compared.before)
          ) {
            await tx.deliveries.saveBaseline(compared.after);
          }
        }
        // Nothing went to the target, so what it holds is as it was
        if (result.status === 'succeeded' && !heldAsIs) {
          await sent?.(tx);
          const operations = takesOff
            ? delisted.map(entity_id => ({
                entity_id,
                operation: 'unpublish' as const,
                level: null,
                values: null
              }))
            : rollback?.operations;
          await recordRollbackDelivery(
            tx,
            target,
            started,
            delivered,
            operations,
            removed,
            finishedAt
          );
          await recordListings(tx, {
            workspaceId: target.workspace_id,
            targetId: target.id,
            runId: started.id,
            releaseId,
            historySequence: position,
            layout: layoutOf(target),
            at: finishedAt,
            rows: takesOff
              ? []
              : operations === undefined
                ? delivered
                : operations.flatMap(operation => operationRow(operation) ?? []),
            unpublished: [
              ...(operations ?? [])
                .filter(item => item.operation === 'unpublish')
                .map(item => item.entity_id),
              ...dropped
            ],
            replaces:
              (isFeedFormat(target.format) || started.content === 'full') &&
              !takesOff &&
              releaseId === null,
            rootOf: sentRootOf
          });
          if (gone.length > 0) await tx.listings.markForRemoval(target.id, gone);
          if (!started.delist && target.follows !== 'live') {
            await tx.deliveries.saveHolding({
              target_id: target.id,
              run_id: started.id,
              locale: target.locale
            });
            await holdWaitingReleases(tx, target);
          }
          if (
            !takesOff &&
            started.content === null &&
            supportsFastPath(target.method, target.format)
          ) {
            await tx.deliveries.saveBaseline({
              target_id: target.id,
              layout: layoutOf(target),
              // What was held back may have changed before the export, so all are compared once
              position: rejectedRecords > 0 ? null : position,
              matched: null,
              unconfirmed: [],
              access: null
            });
          }
          if (releaseId !== null) await tx.releases.markPublished(releaseId, finishedAt);
        }
        if (
          result.status === 'succeeded' &&
          releaseId === null &&
          !started.delist &&
          !started.assets_only &&
          reason !== 'no_matches'
        ) {
          // Criteria that changed meanwhile are for the next delivery to go by
          await markUnmatched(tx);
        }
        await tx.deliveries.replaceRejections(started.id, rejections);
        await tx.deliveries.updateRun({
          ...started,
          ...result,
          reason,
          content_hash: result.status === 'succeeded' ? contentHash : null,
          removed_records: result.status === 'succeeded' ? removedRecords : 0,
          file_id: fileId,
          history_sequence: position,
          rejected_records: rejectedRecords,
          validation_reach: validationReach,
          finished_at: result.status === 'queued' ? null : finishedAt
        });
        // What was archived since the last delivery, or no longer matches, follows it
        if (result.status === 'succeeded') {
          await queueDelistRun(tx, target, target.owner_user_id);
        }
        if (result.status !== 'queued') {
          await settleLiveRun(tx, started.live_run_id);
          await startDueFull(tx, target);
        }
        return { checkpoint: null, done: 0 };
      });
    };

    /** Ends the run without sending anything. */
    const skip = async (reason: DeliverySkipReason) => {
      heldAsIs = true;
      await saveOutcome({ status: 'succeeded', reason, error: null, records: 0, bytes: 0 });
      return { skipped: reason };
    };
    /** Whether a run of the live delivery would send what the target was sent last, and holds. */
    const isUnchanged = async () => {
      if (started.live_run_id === null || live === null || live.run_unchanged) return false;
      const previous = await db.deliveries.comparableRun(target.id, started.id);
      return (
        previous?.status === 'succeeded' &&
        previous.content_hash === contentHash &&
        holdsAll(await db.listings.listed(target.id), delivered)
      );
    };
    /** Why a run of the live delivery that found no difference to send counts as skipped. */
    const nothingSent = (): DeliverySkipReason | null =>
      started.live_run_id === null || live?.run_unchanged ? null : 'unchanged';

    /**
     * What the receiver knows the delivery by. A target that is sent only changes can get something
     * else on a new attempt, which is not to be taken for a repeat.
     */
    const deliveryId = () =>
      started.content !== null && context.attempt > 1
        ? `${started.id}-${context.attempt}`
        : started.id;

    let owner: Awaited<ReturnType<typeof runAccess>> | undefined;
    const send = async (
      files: readonly DeliveryFile[],
      records = files[0]!.records,
      sent?: (tx: DatabaseAdapter) => Promise<void>
    ) => {
      const { userId, workspaceId } = owner!;
      const secret = prepareSend(target, env);
      await context.commitChunk(async tx => {
        await markRollbackSend(tx, target, started.id, {
          generation: rollback?.generation,
          tried
        });
        return { checkpoint: context.checkpoint, done: 0 };
      });
      context.signal.throwIfAborted();

      let writtenPath: string | null = null;
      if (
        target.method !== 'file' &&
        target.method !== 'amazon' &&
        target.method !== 'google_merchant'
      ) {
        writtenPath = await sendFiles(senders, target.method, {
          target,
          secret,
          files,
          runId: deliveryId(),
          env,
          signal: context.signal
        });
      }
      const bytes = files.reduce((total, file) => total + file.bytes.byteLength, 0);
      await saveOutcome(
        { status: 'succeeded', error: null, records, bytes, written_path: writtenPath },
        target.method === 'file'
          ? tx =>
              storeDeliveryFile(
                tx,
                { workspaceId, runId: context.runId, userId },
                files.length === 1 ? files[0]! : zipOf(files, target.channel_code)
              )
          : undefined,
        sent
      );
      return { records, bytes };
    };

    /**
     * Uploads the files that the rows refer to, and reports the records of those that could not be.
     * Returns these, which are held back: nothing is sent that refers to a file that is not there.
     */
    const uploadFiles = async (
      rows: readonly ExportedEntity[],
      /** Whether there is something to send without the rows */
      { orElse = false } = {}
    ): Promise<ReadonlySet<string>> => {
      if (folder === null) return new Set();
      const { method } = target;
      if (method !== 's3' && method !== 'sftp' && method !== 'local') return new Set();
      if (files.open === undefined) {
        throw new DeliveryError('The installation cannot read the files of assets', true);
      }
      const referred = rows.map(row => ({
        entity_id: row.entity_id,
        files: referredFiles(row, target)
      }));
      const problems = await uploadAssetFiles({
        db,
        request: {
          target,
          secret: prepareSend(target, env),
          localRoot: env.devDeliveryDir,
          runId: started.id,
          network: env.webhooks,
          signal: context.signal
        },
        run: started,
        folder,
        files: [
          ...new Map(referred.flatMap(row => row.files.map(file => [file.name, file]))).values()
        ],
        open: files.open,
        uploader: (files.uploaders ?? defaultUploaders)[method],
        deadline: uploadUntil,
        save: store =>
          context.commitChunk(async tx => {
            await store(tx);
            return { checkpoint: context.checkpoint, done: 0 };
          }),
        counted: counts => Object.assign(started, counts)
      });
      const found = referred.flatMap(({ entity_id, files: needed }) =>
        needed.flatMap(({ name, asset_name }) => {
          const problem = problems.get(name);
          return problem === undefined
            ? []
            : [{ entity_id, field: asset_name, reason: { code: 'asset' as const, problem } }];
        })
      );
      if (found.length === 0) return new Set();
      report([...rejections, ...found]);
      const held = new Set(found.map(item => item.entity_id));
      // It may pass, as when the storage is away, so it is tried again
      if (!orElse && rows.every(row => held.has(row.entity_id))) {
        throw new DeliveryError(DELIVERY_ALL_REJECTED_MESSAGE);
      }
      return held;
    };

    /** Uploads the files of all that the target holds, and sends no data. */
    const sendFilesOnly = async () => {
      // What it was sent stays as it was
      heldAsIs = true;
      const pending = new Set(
        (await db.listings.pending(target.workspace_id, target.id)).map(item => item.entity_id)
      );
      const held = (await db.listings.listed(target.id)).filter(
        listing => !pending.has(listing.entity_id)
      );
      const rows = held.map(listing => inCurrentNames(target)(listing.row));
      await uploadFiles(await withoutExpired(db, target.workspace_id, rows));
      await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
      return { assets: started.assets_uploaded };
    };

    /** The records to take off, with where their pages lead to. */
    const delistingsOf = async (listings: readonly Pick<ListingDb, 'entity_id' | 'root_id'>[]) => {
      const archives = await db.listings.getArchives(target.workspace_id, [
        ...new Set(listings.flatMap(item => [item.entity_id, item.root_id]))
      ]);
      const redirects = new Map(archives.map(item => [item.entity_id, item.redirect_url]));
      return listings.map(({ entity_id, root_id }) => ({
        entity_id,
        redirect_url: redirects.get(entity_id) ?? redirects.get(root_id) ?? null
      }));
    };

    /** The file that takes the records off a target that does not get complete files. */
    const delistFile = async (
      listings: readonly Pick<ListingDb, 'entity_id' | 'root_id'>[],
      format: 'json' | 'csv'
    ) => buildDelistFile(await delistingsOf(listings), format, started.id);

    /** Marks what the target holds that no longer matches, unless the criteria changed meanwhile. */
    const markUnmatched = async (tx: DatabaseAdapter) => {
      const current = await tx.liveDeliveries.getDeliveryOfTarget(target.id);
      if (
        current?.id !== live?.id ||
        current?.updated_at.getTime() !== live?.updated_at.getTime()
      ) {
        return;
      }
      await tx.listings.markUnmatched(
        target.id,
        live?.when_unmatched === 'remove' ? (matched ?? null) : null
      );
    };

    /**
     * Sends a target that gets only changes what it does not hold yet and takes off what is to go,
     * or everything when what it holds is not known.
     */
    const sendChanges = async (channel: ChannelDb, leaving?: readonly ListingDb[]) => {
      const baseline = await db.deliveries.getBaseline(target.id);
      const known = baseline?.layout === layoutOf(target) ? baseline : null;
      const full = leaving === undefined && known === null;
      started.content = full ? 'full' : 'changes';
      let rows: ExportedEntity[] = [];
      let removals: string[] = delisted;
      let after = known;
      if (leaving === undefined) {
        const { workspace_id: workspaceId } = target;
        position = await db.events.headSequence(workspaceId);
        await context.commitChunk(async tx => {
          await tx.locales.isChannelPaused(workspaceId, target.channel_code);
          await markUnmatched(tx);
          return { checkpoint: context.checkpoint, done: 0 };
        });
        const { access } = owner!;
        const asked = { db, target, channel, access, live, matched, position };
        const plan =
          known === null
            ? await prepareFull({ ...asked, signal: context.signal })
            : await prepareChanges({ ...asked, signal: context.signal, baseline: known });
        report(plan.rejections);
        rows = plan.upserts;
        removals = plan.removals;
        after = plan.next;
        sentRootOf = plan.rootOf;
        if (full && rows.length === 0) {
          if (rejectedRecords > 0) throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
          if (matched !== undefined) return skip('no_matches');
        }
        const failed = await uploadFiles(rows, { orElse: !full && removals.length > 0 });
        if (failed.size > 0) {
          rows = rows.filter(row => !failed.has(row.entity_id));
          // Nothing else tells the next delivery to look at them again
          after = {
            ...plan.next,
            unconfirmed: [...new Set([...plan.next.unconfirmed, ...failed])]
          };
        }
      } else if (known !== null) {
        const gone = new Set(removals);
        after = { ...known, unconfirmed: known.unconfirmed.filter(id => !gone.has(id)) };
      }
      if (!full && rows.length === 0 && removals.length === 0) {
        compared = { before: known!, after: after! };
        return skip('unchanged');
      }

      const held = new Map(
        leaving?.map(listing => [listing.entity_id, listing.root_id]) ??
          (removals.length === 0
            ? []
            : await db.listings.pending(target.workspace_id, target.id)
          ).map(listing => [listing.entity_id, listing.root_id])
      );
      const at = new Date();
      const file = buildChangesFile(
        rows,
        await delistingsOf(
          removals.map(entity_id => ({ entity_id, root_id: held.get(entity_id) ?? entity_id }))
        ),
        {
          type: started.content,
          format: target.format as 'json' | 'csv',
          deliveryId: deliveryId(),
          at,
          template: target.output_template,
          names: isAutomaticFile(target) ? await loadFieldNames(db, channel) : NO_FIELD_NAMES,
          publicAppUrl: env.publicAppUrl,
          assetsFolder: folder
        }
      );
      // The answer to it can be lost, so what is in the file is not known until it is confirmed
      const before: DeliveryBaselineDb | null = full
        ? {
            target_id: target.id,
            layout: '',
            position: null,
            matched: null,
            unconfirmed: [],
            access: null
          }
        : known && {
            ...known,
            unconfirmed: [
              ...new Set([...known.unconfirmed, ...rows.map(row => row.entity_id), ...removals])
            ]
          };
      if (before !== null) {
        let current = true;
        await context.commitChunk(async tx => {
          const { workspace_id, channel_code, id } = target;
          await tx.locales.isChannelPaused(workspace_id, channel_code);
          const saved = await tx.deliveries.getTarget(workspace_id, channel_code, id, true);
          current =
            saved?.updated_at.getTime() === target.updated_at.getTime() &&
            isDeepStrictEqual(await tx.deliveries.getBaseline(id), baseline);
          if (current) await tx.deliveries.saveBaseline(before);
          return { checkpoint: context.checkpoint, done: 0 };
        });
        // What was made is for settings that no longer hold
        if (!current) throw new DeliveryError('The target changed while its delivery was made');
        compared = { before, after: after! };
      }
      delivered = rows;
      if (leaving === undefined) dropped = removals;
      removedRecords = removals.length;
      return send([file], rows.length);
    };

    /** Takes the records of a release that removes products off the target. */
    const sendRemoval = async (channel: ChannelDb, ids: ReadonlySet<string>) => {
      takesOff = true;
      const listed = await db.listings.listed(target.id);
      const leaving = listed.filter(listing => ids.has(listing.entity_id));
      delisted = leaving.map(listing => listing.entity_id);
      // Taken off meanwhile, as they were archived
      if (leaving.length === 0) {
        await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
        return { records: 0, bytes: 0 };
      }
      if (target.format === 'amazon_listings') return sendAmazon(channel);
      if (target.format === 'google_merchant') return sendMerchant(channel, leaving);
      if (!isFeedFormat(target.format)) {
        return send([await delistFile(leaving, target.format === 'csv' ? 'csv' : 'json')]);
      }
      const { held } = await heldState(db, target);
      const kept = held.filter(listing => !ids.has(listing.entity_id));
      const keptIds = new Set(kept.map(listing => listing.entity_id));
      dropped = listed.map(item => item.entity_id).filter(id => !ids.has(id) && !keptIds.has(id));
      const file = buildDeliveryFile(
        kept.map(listing => inCurrentNames(target)(listing.row)),
        target.format,
        channel.code,
        started.created_at,
        target.output_template,
        await feedContext(target.format, target.workspace_id, channel.label, target.locale)
      );
      return send([file], leaving.length);
    };

    /** Sends what a GDSN target has to send, which may be nothing. */
    const sendGdsn = async (gdsn: GdsnSend, records = gdsn.records) => {
      if (gdsn.files.length > 0) return send(gdsn.files, records, gdsn.record);
      const reason = started.delist ? null : nothingSent();
      await saveOutcome({ status: 'succeeded', reason, error: null, records, bytes: 0 });
      return { records, bytes: 0 };
    };

    /** Puts what the receiver refused at once in the report, besides what was held back. */
    const report = (found: typeof rejections) => {
      rejections = found;
      rejectedRecords = new Set(found.map(item => item.entity_id)).size;
      if (rejectedRecords > 0) validationReach = reachAtStart(owner!.access, 'export');
    };

    /** Lists on Amazon what changed or a release froze, or deletes what is to go. */
    const sendAmazon = async (channel: ChannelDb, frozen?: ExportedEntity[]) => {
      if (target.amazon === null) {
        throw new PermanentJobError('The target has no Amazon settings');
      }
      const client = createSpApiClient({
        settings: target.amazon,
        secret: secretOf(target, env),
        apiUrl: env.amazonApiUrl,
        signal: context.signal
      });
      const commit = (store: (tx: DatabaseAdapter) => Promise<void>) =>
        context.commitChunk(async tx => {
          await store(tx);
          return { checkpoint: context.checkpoint, done: 0 };
        });
      if (takesOff) {
        await deleteAmazonListings(db, target, client, new Set(delisted), commit);
        const records = delisted.length;
        await saveOutcome({ status: 'succeeded', error: null, records, bytes: 0 });
        return { records, bytes: 0 };
      }
      // What a release holds is from before
      if (frozen === undefined) position = await db.events.headSequence(target.workspace_id);
      const prepared =
        frozen === undefined
          ? await prepareAmazonListings({
              db,
              target,
              channel,
              access: owner!.access,
              client,
              publicAppUrl: env.publicAppUrl,
              rootIds: matched
            })
          : await buildAmazonListings({
              target,
              entities: frozen,
              parentOf: frozenParent,
              schemaOf: amazonSchemas(db, client, target),
              publicAppUrl: env.publicAppUrl,
              taken: await takenSkus(db, target, frozen)
            });
      report([...rejections, ...prepared.rejections]);
      if (rejectedRecords > 0 && prepared.listings.length === 0) {
        throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
      }
      if (matched !== undefined && prepared.listings.length === 0) return skip('no_matches');
      const { held, records, bytes, ...sent } = await sendAmazonListings(
        db,
        target,
        client,
        prepared.listings,
        commit,
        started
      );
      report([...rejections, ...sent.rejections]);
      if (frozen !== undefined && held.length === 0 && sent.rejections.length > 0) {
        throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
      }
      delivered = held;
      const reason = bytes === 0 ? nothingSent() : null;
      await saveOutcome({ status: 'succeeded', reason, error: null, records, bytes });
      return { records, bytes };
    };

    /** Puts what changed or a release froze in Merchant Center, or takes what is to go out of it. */
    const sendMerchant = async (
      channel: ChannelDb,
      leaving: readonly ListingDb[] = [],
      frozen?: ExportedEntity[]
    ) => {
      if (target.merchant === null) {
        throw new PermanentJobError('The target has no Merchant Center settings');
      }
      // Targets saved before Google was asked about products have no schedule for it yet
      await syncMerchantStatusSchedule(db, target);
      const client = createMerchantClient({
        settings: target.merchant,
        secret: secretOf(target, env),
        apiUrl: env.merchantApiUrl,
        signal: context.signal
      });
      // Keeps the lease of a long delivery
      const alive = () =>
        context.commitChunk(async () => ({ checkpoint: context.checkpoint, done: 0 }));
      if (takesOff) {
        await deleteMerchantProducts(target, client, leaving, alive);
        const records = leaving.length;
        const gone = new Set(leaving.map(listing => listing.entity_id));
        await saveOutcome({ status: 'succeeded', error: null, records, bytes: 0 }, undefined, tx =>
          markMerchantItemsDeleted(tx, target, gone)
        );
        return { records, bytes: 0 };
      }
      if (frozen === undefined) position = await db.events.headSequence(target.workspace_id);
      else {
        const taken = rejectTakenOffers(target, frozen, await takenOfferIds(db, target, frozen));
        const ids = new Set(taken.map(item => item.entity_id));
        rejections = [...rejections, ...taken];
        frozen = frozen.filter(entity => !ids.has(entity.entity_id));
      }
      const prepared =
        frozen === undefined
          ? await prepareMerchantProducts({
              db,
              target,
              channel,
              access: owner!.access,
              publicAppUrl: env.publicAppUrl,
              rootIds: matched
            })
          : buildMerchantProducts(target, frozen, env.publicAppUrl);
      report([...rejections, ...prepared.rejections]);
      if (prepared.products.length === 0) {
        if (rejectedRecords > 0) throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
        if (matched !== undefined) return skip('no_matches');
        await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
        return { records: 0, bytes: 0 };
      }
      contentHash = sentFingerprint(
        target,
        prepared.products.map(({ product }) => product)
      );
      delivered = prepared.products.map(({ entity }) => entity);
      if ((await isUnchanged()) && !(await merchantItemsExpire(db, target)))
        return skip('unchanged');
      context.signal.throwIfAborted();
      const sent = await sendMerchantProducts(client, prepared.products, alive);
      report([...rejections, ...sent.rejections]);
      // Nothing was taken by Google, so there is nothing to call a delivery
      if (sent.records === 0) throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
      delivered = sent.held.map(({ entity }) => entity);
      await saveOutcome(
        { status: 'succeeded', error: null, records: sent.records, bytes: sent.bytes },
        undefined,
        tx => saveMerchantItems(tx, target, started.id, sent.held)
      );
      return { records: sent.records, bytes: sent.bytes };
    };

    try {
      owner = await runAccess(db, target.workspace_id, target.owner_user_id, {
        reach: target.reach,
        token_grant: null
      });
      const { access, workspaceId } = owner;
      const channel = await db.locales.getChannel(target.workspace_id, target.channel_code);
      if (channel === null) throw new PermanentJobError('The channel is gone');
      if (started.assets_only) return await sendFilesOnly();
      if (started.delist) {
        const pending = await db.listings.pending(workspaceId, target.id);
        delisted = pending.map(listing => listing.entity_id);
        if (pending.length === 0) {
          await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
          return { records: 0, bytes: 0 };
        }
        if (target.send === 'changes') return await sendChanges(channel, pending);
        if (target.format === 'amazon_listings') return await sendAmazon(channel);
        if (target.format === 'google_merchant') return await sendMerchant(channel, pending);
        if (target.format === 'gdsn_xml') {
          const gdsn = await prepareGdsnDiscontinue(db, target, channel.code, new Set(delisted));
          return await sendGdsn(gdsn, pending.length);
        }
        let file: DeliveryFile;
        if (isFeedFormat(target.format)) {
          const gone = new Set(delisted);
          const kept = (await db.listings.listed(target.id))
            .filter(listing => !gone.has(listing.entity_id))
            .map(listing => inCurrentNames(target)(listing.row));
          // The file is the whole feed; what it reports is what was taken off
          file = {
            ...buildDeliveryFile(
              kept,
              target.format,
              channel.code,
              started.created_at,
              target.output_template,
              await feedContext(target.format, workspaceId, channel.label, target.locale)
            ),
            records: pending.length
          };
        } else {
          file = await delistFile(pending, target.format === 'csv' ? 'csv' : 'json');
        }
        return await send([file]);
      }
      if (releaseId === null) {
        const missing = await missingSourcesOf(db, channel)(target);
        if (missing.length > 0) throw new MissingSourcesError(target, missing);
      }
      if (live !== null && live.selection !== null) {
        matched = await liveMatches(db, live, channel, target.locale, context.signal);
        if (matched.length === 0) return await skip('no_matches');
      }
      if (releaseId === null) {
        if (target.send === 'changes') return await sendChanges(channel);
        if (target.format === 'amazon_listings') return await sendAmazon(channel);
        if (target.format === 'google_merchant') return await sendMerchant(channel);
      }
      if (target.format === 'gdsn_xml') {
        if (releaseId !== null) {
          throw new PermanentJobError('A GDSN target sends changes, not releases');
        }
        position = await db.events.headSequence(workspaceId);
        const gdsn = await prepareGdsnSend(db, target, channel, access, matched, env.publicAppUrl);
        rejections = gdsn.rejections;
        rejectedRecords = gdsn.rejectedRecords;
        if (rejectedRecords > 0) {
          validationReach = reachAtStart(access, 'export');
          if (gdsn.accepted === 0) throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
        }
        if (matched !== undefined && gdsn.accepted === 0) return await skip('no_matches');
        delivered = gdsn.delivered;
        return await sendGdsn(gdsn.send);
      }
      let entities: ExportedEntity[];
      /** The rows are all a release has of their products, and not only some variants. */
      let wholeProducts = false;
      let checkedPlan: ReturnType<typeof validateDelivery> | undefined;
      if (releaseId === null) {
        position = await db.events.headSequence(workspaceId);
        entities = await exportChannel(
          db,
          channel,
          target.locale,
          access,
          matched,
          exportOptionsOf(target)
        );
        if (matched !== undefined && entities.length === 0) return await skip('no_matches');
      } else {
        if (!canReadReleases(access)) {
          throw new PermanentJobError(
            'The delivery owner no longer has workspace-wide record access'
          );
        }
        const row = await db.releases.getSummary(workspaceId, channel.code, releaseId);
        if (row === null || row.locale !== target.locale || row.captured_at === null) {
          throw new PermanentJobError(
            'The release is unavailable for the target channel or locale'
          );
        }
        const publication = publicationOf(row);
        const snapshot =
          row.rollback_source_id === null && publication?.options.action !== 'remove'
            ? await db.releases.readSnapshot(workspaceId, channel.code, target.locale, releaseId)
            : '[]';
        if (snapshot === null) throw new PermanentJobError('The release snapshot is unavailable');
        entities = (JSON.parse(snapshot) as ExportedEntity[])
          // An Amazon target has no layout, so nothing it is sent is made of its links
          .map(row => (target.amazon === null ? row : withoutLinks(row)))
          .map(row => (sendsAssets(target) ? forFolder(row, folder) : withoutAssets(row)))
          .map(inCurrentNames(target));
        if (publication === null) {
          if (
            policyApplies(
              await db.releases.getPolicy(workspaceId),
              (row.selected_products ?? 0) - (row.excluded_products ?? 0)
            )
          ) {
            throw new PermanentJobError('Publish this release through its delivery plan');
          }
        } else {
          const planned = publication.targets.find(
            item => item.run_id === started.id && item.id === target.id
          );
          const request = await db.releases.getRequest(workspaceId, releaseId);
          if (!request || !planned || planned.version !== targetVersion(target)) {
            throw new PermanentJobError('The approved delivery target changed');
          }
          await captureAccess(db, request, new Date());
          if (
            publication.approval_role !== null &&
            (publication.approved_by === null ||
              !(await mayApproveRelease(
                db,
                workspaceId,
                publication.approved_by,
                publication.approval_role
              )))
          ) {
            throw new PermanentJobError('Release sign-off is no longer valid');
          }
          if (publication.options.action === 'remove') {
            return await sendRemoval(channel, new Set(planned.entity_ids));
          }
          wholeProducts = true;
          rollback = planned.rollback;
          tried = planned.tried_runs;
          if (row.rollback_source_id !== null && rollback === undefined) {
            throw new PermanentJobError('The rollback operations are unavailable');
          }
          const ids = new Set(planned.entity_ids);
          checkedPlan = {
            accepted: entities.filter(entity => ids.has(entity.entity_id)),
            rejections: planned.rejections,
            rejectedRecords: new Set(planned.rejections.map(item => item.entity_id)).size
          };
        }
      }
      const validation = checkedPlan ?? checkDelivery(entities, target);
      rejections = validation.rejections;
      rejectedRecords = validation.rejectedRecords;
      if (rejectedRecords > 0) {
        validationReach = reachAtStart(access, 'export');
        if (validation.accepted.length === 0)
          throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
      }
      // A record archived after a release was captured is still pulled from it
      let content: ExportedEntity[];
      if (releaseId === null) {
        delivered = validation.accepted;
        content = delivered;
      } else {
        const lineage = await loadLineage(db, workspaceId);
        delivered = validation.accepted.filter(entity => !lineage.isArchived(entity.entity_id));
        content = delivered;
        if (rollback !== undefined) {
          // What moves by itself, such as stock, is as the target holds it by now
          const { held } = await heldState(db, target);
          const asHeld = keepHeld(
            keptFields(target),
            new Map(heldInCurrentNames(target, held).map(listing => [listing.entity_id, listing]))
          );
          const operations = rollback.operations
            .filter(({ operation, entity_id }) => {
              return operation === 'unpublish' || !lineage.isArchived(entity_id);
            })
            .map(operation => {
              const row = operationRow(operation);
              if (row === null) return operation;
              const { values, links, texts } = asHeld(inCurrentNames(target)(row));
              return {
                ...operation,
                values,
                ...((links ?? texts) && {
                  extras: {
                    ...operation.extras,
                    ...(links && { links }),
                    ...(texts && { texts })
                  }
                })
              };
            });
          rollback = { ...rollback, operations };
          if (operations.length === 0) {
            await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
            return { records: 0, bytes: 0 };
          }
          if (isFeedFormat(target.format)) {
            const leaving = new Set(
              operations
                .filter(({ operation }) => operation === 'unpublish')
                .map(operation => operation.entity_id)
            );
            const merged = mergeHeld(
              target,
              held.filter(listing => !leaving.has(listing.entity_id)),
              operations.flatMap(operation => operationRow(operation) ?? []),
              lineage.rootOf,
              false
            );
            content = merged.rows;
            const ids = new Set(content.map(row => row.entity_id));
            dropped = (await db.listings.listed(target.id))
              .map(listing => listing.entity_id)
              .filter(id => !ids.has(id) && !leaving.has(id));
            if (merged.duplicates.length > 0) {
              rejections = merged.duplicates;
              rejectedRecords = new Set(rejections.map(item => item.entity_id)).size;
              validationReach = reachAtStart(access, 'export');
            }
          }
        } else {
          const roots = await db.releases.getRoots(releaseId);
          const rootOf = (id: string) => roots[id] ?? lineage.rootOf(id);
          const { held } = await heldState(db, target);
          if (isFeedFormat(target.format)) {
            const merged = mergeHeld(target, held, delivered, rootOf, wholeProducts);
            content = merged.rows;
            const ids = new Set(content.map(row => row.entity_id));
            dropped = (await db.listings.listed(target.id))
              .map(listing => listing.entity_id)
              .filter(id => !ids.has(id));
            const refused = new Set(merged.duplicates.map(item => item.entity_id));
            const products = new Set(delivered.map(row => rootOf(row.entity_id)));
            removed = held
              .filter(({ entity_id, root_id }) => {
                return !ids.has(entity_id) && (refused.has(entity_id) || products.has(root_id));
              })
              .map(listing => listing.entity_id);
            if (merged.duplicates.length > 0) {
              rejections = [...rejections, ...merged.duplicates];
              rejectedRecords = new Set(rejections.map(item => item.entity_id)).size;
              validationReach = reachAtStart(access, 'export');
            }
          } else if (wholeProducts) {
            gone = goneVariants(held, delivered, rootOf);
            removed = gone;
          }
          if (target.format === 'amazon_listings') {
            return await sendAmazon(channel, keepUpdates(target, held, delivered));
          }
          if (target.format === 'google_merchant') {
            return await sendMerchant(channel, [], delivered);
          }
        }
      }
      const feed = await feedContext(target.format, workspaceId, channel.label, target.locale);
      const names = isAutomaticFile(target) ? await loadFieldNames(db, channel) : NO_FIELD_NAMES;
      if (releaseId === null) {
        // Rows are kept by the ids of attributes, so another name for one is not seen in them
        const keys = new Set(delivered.flatMap(row => Object.keys(row.values)));
        const used = [...names].filter(([id]) => keys.has(id));
        contentHash = sentFingerprint(target, [
          { ...feed, etim: [...(feed.etim ?? [])] },
          delivered,
          ...(used.length > 0 ? [used] : [])
        ]);
        if (await isUnchanged()) return await skip('unchanged');
      }
      if (folder !== null) {
        if (releaseId !== null) {
          delivered = await withoutExpired(db, workspaceId, delivered);
          if (rollback !== undefined) {
            const restored = await withoutExpired(
              db,
              workspaceId,
              rollback.operations.flatMap(operation => operationRow(operation) ?? [])
            );
            const assets = new Map(restored.map(row => [row.entity_id, row.assets]));
            rollback = {
              ...rollback,
              operations: rollback.operations.map(operation => {
                const left = assets.get(operation.entity_id);
                return left === undefined
                  ? operation
                  : { ...operation, extras: { ...operation.extras, assets: left } };
              })
            };
          }
        }
        const taken = rollback?.operations.filter(item => item.operation === 'unpublish') ?? [];
        const failed = await uploadFiles(
          rollback?.operations.flatMap(operation => operationRow(operation) ?? []) ?? delivered,
          { orElse: taken.length > 0 }
        );
        if (failed.size > 0) {
          delivered = delivered.filter(row => !failed.has(row.entity_id));
          rollback &&= {
            ...rollback,
            operations: rollback.operations.filter(({ entity_id }) => !failed.has(entity_id))
          };
          // Another delivery is to try them again, also when nothing else has changed
          contentHash = null;
        }
        content = delivered;
      }
      const file =
        rollback === undefined || isFeedFormat(target.format)
          ? buildDeliveryFile(
              content,
              target.format,
              channel.code,
              releaseId === null ? new Date() : started.created_at,
              target.output_template,
              { ...feed, assetsFolder: folder },
              names
            )
          : buildRollbackFile(
              rollback.operations,
              target.format,
              started.id,
              releaseId!,
              target.output_template,
              names,
              env.publicAppUrl,
              sendsAssets(target),
              folder
            );

      return await send([file], rollback?.operations.length);
    } catch (error) {
      if (error instanceof LeaseLostError || context.signal.aborted) throw error;
      if (error instanceof ContinueJobError) {
        await saveOutcome({ status: 'queued', error: null, records: 0, bytes: 0 });
        throw error;
      }
      const message = messageOf(error);
      const permanent = isPermanent(error);
      // A failure that may pass is queued again until the job gives up, which `onFailed` records
      await saveOutcome({
        status: permanent ? 'failed' : 'queued',
        reason: reasonOf(error),
        error: message,
        records: 0,
        bytes: 0
      });
      throw permanent ? new PermanentJobError(message) : new Error(message);
    }
  },

  onFailed: jobRun => failDeliveryRun(db, jobRun)
});

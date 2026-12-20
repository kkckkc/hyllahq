import type { PlannedTarget } from '../releases/db/releasesDatabase';
import { ETIM_ATTRIBUTE_CODE } from '@hyllahq/api-types/bmecatFeed';
import { markRollbackSend, recordRollbackDelivery } from '../releases/rollbackHistory';
import { randomUUID } from 'node:crypto';
import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  DELIVERY_JOB_TYPE,
  type DeliveryFormat,
  isFeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { AiConfig, WebhookConfig } from '../../config';
import { createLogger } from '../../utils/logger';
import { decryptSecret } from '../ai/aiEncryption';
import { exportChannel } from '../channels/channelExport';
import { enqueueJob } from '../jobs/enqueueJob';
import { loadLineage, recordListings } from '../listings/listingService';
import { type JobDefinition, LeaseLostError } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { canReadReleases, captureAccess, mayApproveRelease } from '../releases/releaseAccess';
import { policyApplies, publicationOf, targetVersion } from '../releases/publicationPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import { runAccess } from '../transfers/transferSupport';
import { reachAtStart } from '../transfers/runAuthority';
import type { DeliveryRunDb, DeliveryTargetDb } from './db/deliveriesDatabase';
import { DeliveryError, scrubMessage } from './deliveryErrors';
import {
  buildDeliveryFile,
  type FeedContext,
  buildDelistFile,
  buildRollbackFile,
  type DeliveryFile
} from './deliveryOutput';
import { checkDelivery, type validateDelivery } from './deliveryValidation';
import type { DeliverySender } from './senders/deliverySender';
import {
  deleteAmazonListings,
  prepareAmazonListings,
  sendAmazonListings
} from './amazon/amazonDelivery';
import { createSpApiClient } from './amazon/spApiClient';
import { prepareGdsnDiscontinue, prepareGdsnSend, zipOf, type GdsnSend } from './gdsnDelivery';
import { storeDeliveryFile } from './senders/fileSender';
import { sendHttp } from './senders/httpSender';
import { sendS3 } from './senders/s3Sender';
import { sendSftp } from './senders/sftpSender';

const logger = createLogger('deliveries');

export const deliveryPayloadSchema = z.object({
  target_id: z.string(),
  release_id: z.string().optional()
});
export type DeliveryPayload = z.infer<typeof deliveryPayloadSchema>;

/** What starts a delivery: scheduled runs and one-off runs both carry the id of the target. */
export const deliveryJobType = {
  type: DELIVERY_JOB_TYPE,
  payloadSchema: deliveryPayloadSchema
};

/**
 * Queues a delivery that takes the archived records off the target, when it holds any. A target
 * with a delivery underway gets it once that one succeeds.
 */
export const queueDelistRun = async (
  tx: DatabaseAdapter,
  target: DeliveryTargetDb,
  createdBy: string
) => {
  if (!target.enabled || (await tx.deliveries.hasActiveRun(target.id))) return null;
  if ((await tx.listings.pending(target.workspace_id, target.id)).length === 0) return null;
  const job = await enqueueJob(
    tx,
    deliveryJobType,
    { target_id: target.id },
    { workspaceId: target.workspace_id, createdBy }
  );
  const run: DeliveryRunDb = {
    id: randomUUID(),
    target_id: target.id,
    release_id: null,
    job_run_id: job.id,
    trigger_kind: 'manual',
    delist: true,
    status: 'queued',
    records: 0,
    rejected_records: 0,
    validation_reach: null,
    bytes: 0,
    file_id: null,
    error: null,
    created_at: new Date(),
    started_at: null,
    finished_at: null
  };
  await tx.deliveries.createRun(run);
  return run;
};

export type DeliverySenders = Record<'http' | 's3' | 'sftp', DeliverySender>;

export const defaultSenders: DeliverySenders = { http: sendHttp, s3: sendS3, sftp: sendSftp };

type Environment = {
  ai: Pick<AiConfig, 'encryption'>;
  webhooks: WebhookConfig;
  publicAppUrl?: string;
  /** Replaces the hosts of Amazon, for tests. */
  amazonApiUrl?: string | undefined;
};

/** A message about a failure that is safe to store and show. */
const messageOf = (error: unknown) => {
  if (error instanceof DeliveryError || error instanceof PermanentJobError) return error.message;
  // Errors about what the owner may export; written for the callers of the API
  if (error instanceof ORPCError) return error.message;
  logger.error('A delivery failed unexpectedly', error);
  return 'The delivery failed unexpectedly';
};

const isPermanent = (error: unknown) =>
  error instanceof PermanentJobError ||
  error instanceof ORPCError ||
  (error instanceof DeliveryError && error.permanent);

const secretOf = (target: DeliveryTargetDb, env: Environment) => {
  if (target.secret_encrypted === null) {
    throw new DeliveryError('The target has no credential stored', true);
  }
  if (!env.ai.encryption) {
    throw new DeliveryError(
      'The installation cannot read stored credentials: AI_ENCRYPTION_KEY is not set',
      true
    );
  }
  try {
    return decryptSecret(target.secret_encrypted, env.ai.encryption);
  } catch {
    throw new DeliveryError('The stored credential cannot be read', true);
  }
};

/**
 * Delivers what a channel exports to the target: keeps it as a file, or sends it to the URL, the
 * bucket or the server. It holds what the owner of the target can see within the reach stored with
 * it, and stops for good when the owner is no longer active. A run started by a schedule has no
 * delivery run yet; this makes one.
 */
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

export const createDeliveryJob = (
  db: DatabaseAdapter,
  env: Environment,
  senders: DeliverySenders = defaultSenders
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

    let run = await db.deliveries.getRunByJobRun(context.runId);
    const releaseId = context.payload.release_id ?? null;
    if (releaseId !== (run?.release_id ?? null)) {
      throw new PermanentJobError('The delivery no longer has its selected release');
    }
    if (run?.status === 'succeeded') return { records: run.records, bytes: run.bytes };
    if (run === null) {
      run = await db.core.transaction(async tx => {
        const current = await tx.deliveries.getTarget(
          target.workspace_id,
          target.channel_code,
          target.id,
          true
        );
        if (!current?.enabled || (await tx.deliveries.hasActiveRun(target.id))) return null;
        const queued = {
          id: randomUUID(),
          target_id: target.id,
          release_id: null,
          job_run_id: context.runId,
          trigger_kind: 'schedule',
          delist: false,
          status: 'queued',
          records: 0,
          rejected_records: 0,
          validation_reach: null,
          bytes: 0,
          file_id: null,
          error: null,
          created_at: new Date(),
          started_at: null,
          finished_at: null
        } satisfies DeliveryRunDb;
        await tx.deliveries.createRun(queued);
        return queued;
      });
      if (run === null) return { skipped: 'The target is disabled or has a delivery underway' };
    }
    const started: DeliveryRunDb = {
      ...run,
      status: 'running',
      error: null,
      rejected_records: 0,
      validation_reach: null,
      started_at: new Date(),
      finished_at: null
    };
    await db.deliveries.updateRun(started);

    let rejections: ReturnType<typeof validateDelivery>['rejections'] = [];
    let validationReach: DeliveryRunDb['validation_reach'] = null;
    let rejectedRecords = 0;
    let delivered: ExportedEntity[] = [];
    let rollback: PlannedTarget['rollback'];
    let delisted: string[] = [];
    const saveOutcome = async (
      result: Pick<DeliveryRunDb, 'status' | 'error' | 'records' | 'bytes'>,
      store?: (tx: DatabaseAdapter) => Promise<string>,
      sent?: (tx: DatabaseAdapter) => Promise<void>
    ) => {
      await context.commitChunk(async tx => {
        const finishedAt = new Date();
        const fileId = store === undefined ? null : await store(tx);
        if (result.status === 'succeeded') {
          await sent?.(tx);
          const operations = started.delist
            ? delisted.map(entity_id => ({
                entity_id,
                operation: 'unpublish' as const,
                level: null,
                values: null
              }))
            : rollback?.operations;
          await recordRollbackDelivery(tx, target, started, delivered, operations, finishedAt);
          await recordListings(tx, {
            workspaceId: target.workspace_id,
            targetId: target.id,
            runId: started.id,
            at: finishedAt,
            rows: started.delist
              ? []
              : operations === undefined
                ? delivered
                : operations.flatMap(({ entity_id, level, values }) =>
                    values === null ? [] : [{ entity_id, level: level!, values }]
                  ),
            unpublished:
              operations?.filter(item => item.operation === 'unpublish').map(i => i.entity_id) ??
              [],
            replaces: isFeedFormat(target.format) && !started.delist
          });
          if (releaseId !== null) await tx.releases.markPublished(releaseId, finishedAt);
        }
        await tx.deliveries.replaceRejections(started.id, rejections);
        await tx.deliveries.updateRun({
          ...started,
          ...result,
          file_id: fileId,
          rejected_records: rejectedRecords,
          validation_reach: validationReach,
          finished_at: result.status === 'queued' ? null : finishedAt
        });
        // What was archived since the last delivery follows it
        if (result.status === 'succeeded') {
          await queueDelistRun(tx, target, target.owner_user_id);
        }
        return { checkpoint: null, done: 0 };
      });
    };

    let owner: Awaited<ReturnType<typeof runAccess>> | undefined;
    const send = async (
      files: readonly DeliveryFile[],
      records = files[0]!.records,
      sent?: (tx: DatabaseAdapter) => Promise<void>
    ) => {
      const { userId, workspaceId } = owner!;
      const secret = target.method === 'file' ? null : secretOf(target, env);
      await context.commitChunk(async tx => {
        await markRollbackSend(tx, target, started.id, rollback?.generation);
        return { checkpoint: context.checkpoint, done: 0 };
      });
      context.signal.throwIfAborted();

      if (target.method !== 'file' && target.method !== 'amazon') {
        const sender = senders[target.method];
        try {
          for (const [index, file] of files.entries()) {
            await sender({
              config: target.config,
              secret: secret!,
              file,
              // A receiver ignores repeats by the id, so each file needs its own
              deliveryId: index === 0 ? started.id : `${started.id}-${index + 1}`,
              network: env.webhooks,
              signal: context.signal
            });
          }
        } catch (error) {
          if (error instanceof DeliveryError) {
            throw new DeliveryError(scrubMessage(error.message, [secret!]), error.permanent);
          }
          throw new DeliveryError(
            scrubMessage((error as Error).message ?? 'The delivery failed', [secret!])
          );
        }
      }
      const bytes = files.reduce((total, file) => total + file.bytes.byteLength, 0);
      await saveOutcome(
        { status: 'succeeded', error: null, records, bytes },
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

    /** Sends what a GDSN target has to send, which may be nothing. */
    const sendGdsn = async (gdsn: GdsnSend, records = gdsn.records) => {
      if (gdsn.files.length > 0) return send(gdsn.files, records, gdsn.record);
      await saveOutcome({ status: 'succeeded', error: null, records, bytes: 0 });
      return { records, bytes: 0 };
    };

    /** Lists on Amazon what changed, or deletes what was archived. */
    const sendAmazon = async (channel: ChannelDb) => {
      if (releaseId !== null) {
        throw new PermanentJobError('An Amazon target sends changes, not releases');
      }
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
      if (started.delist) {
        await deleteAmazonListings(db, target, client, new Set(delisted), commit);
        const records = delisted.length;
        await saveOutcome({ status: 'succeeded', error: null, records, bytes: 0 });
        return { records, bytes: 0 };
      }
      const prepared = await prepareAmazonListings({
        db,
        target,
        channel,
        access: owner!.access,
        client,
        publicAppUrl: env.publicAppUrl
      });
      rejections = prepared.rejections;
      rejectedRecords = prepared.rejectedRecords;
      if (rejectedRecords > 0) {
        validationReach = reachAtStart(owner!.access, 'export');
        if (prepared.listings.length === 0) {
          throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
        }
      }
      const { held, records, bytes } = await sendAmazonListings(
        db,
        target,
        client,
        prepared.listings,
        commit
      );
      delivered = held;
      await saveOutcome({ status: 'succeeded', error: null, records, bytes });
      return { records, bytes };
    };

    try {
      owner = await runAccess(db, target.workspace_id, target.owner_user_id, {
        reach: target.reach,
        token_grant: null
      });
      const { access, workspaceId } = owner;
      const channel = await db.locales.getChannel(target.workspace_id, target.channel_code);
      if (channel === null) throw new PermanentJobError('The channel is gone');
      if (started.delist) {
        const pending = await db.listings.pending(workspaceId, target.id);
        delisted = pending.map(listing => listing.entity_id);
        if (pending.length === 0) {
          await saveOutcome({ status: 'succeeded', error: null, records: 0, bytes: 0 });
          return { records: 0, bytes: 0 };
        }
        if (target.format === 'amazon_listings') return await sendAmazon(channel);
        if (target.format === 'gdsn_xml') {
          const gdsn = await prepareGdsnDiscontinue(db, target, channel.code, new Set(delisted));
          return await sendGdsn(gdsn, pending.length);
        }
        let file: DeliveryFile;
        if (isFeedFormat(target.format)) {
          const gone = new Set(delisted);
          const kept = (await db.listings.listed(target.id))
            .filter(listing => !gone.has(listing.entity_id))
            .map(listing => listing.row);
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
          const archives = await db.listings.getArchives(workspaceId, [
            ...new Set(pending.flatMap(item => [item.entity_id, item.root_id]))
          ]);
          const redirects = new Map(archives.map(item => [item.entity_id, item.redirect_url]));
          file = buildDelistFile(
            pending.map(({ entity_id, root_id }) => ({
              entity_id,
              redirect_url: redirects.get(entity_id) ?? redirects.get(root_id) ?? null
            })),
            target.format,
            started.id
          );
        }
        return await send([file]);
      }
      if (target.format === 'amazon_listings') return await sendAmazon(channel);
      if (target.format === 'gdsn_xml') {
        if (releaseId !== null) {
          throw new PermanentJobError('A GDSN target sends changes, not releases');
        }
        const gdsn = await prepareGdsnSend(db, target, channel, access);
        rejections = gdsn.rejections;
        rejectedRecords = gdsn.rejectedRecords;
        if (rejectedRecords > 0) {
          validationReach = reachAtStart(access, 'export');
          if (gdsn.accepted === 0) throw new PermanentJobError(DELIVERY_ALL_REJECTED_MESSAGE);
        }
        delivered = gdsn.delivered;
        return await sendGdsn(gdsn.send);
      }
      let entities: ExportedEntity[];
      let checkedPlan: ReturnType<typeof validateDelivery> | undefined;
      if (releaseId === null) {
        entities = await exportChannel(db, channel, target.locale, access);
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
          row.rollback_source_id === null
            ? await db.releases.readSnapshot(workspaceId, channel.code, target.locale, releaseId)
            : '[]';
        if (snapshot === null) throw new PermanentJobError('The release snapshot is unavailable');
        entities = JSON.parse(snapshot) as ExportedEntity[];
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
          rollback = planned.rollback;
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
      if (releaseId === null) delivered = validation.accepted;
      else {
        const { isArchived } = await loadLineage(db, workspaceId);
        delivered = validation.accepted.filter(entity => !isArchived(entity.entity_id));
      }
      const file =
        rollback === undefined
          ? buildDeliveryFile(
              delivered,
              target.format,
              channel.code,
              releaseId === null ? new Date() : started.created_at,
              target.output_template,
              await feedContext(target.format, workspaceId, channel.label, target.locale)
            )
          : buildRollbackFile(
              rollback.operations,
              target.format,
              started.id,
              releaseId!,
              target.output_template
            );

      return await send([file]);
    } catch (error) {
      if (error instanceof LeaseLostError || context.signal.aborted) throw error;
      const message = messageOf(error);
      const permanent = isPermanent(error);
      // A failure that may pass is queued again until the job gives up, which `onFailed` records
      await saveOutcome({
        status: permanent ? 'failed' : 'queued',
        error: message,
        records: 0,
        bytes: 0
      });
      throw permanent ? new PermanentJobError(message) : new Error(message);
    }
  },

  onFailed: async jobRun => {
    const run = await db.deliveries.getRunByJobRun(jobRun.id);
    if (run === null || run.status === 'succeeded' || run.status === 'failed') return;
    await db.deliveries.updateRun({
      ...run,
      status: 'failed',
      error: run.error ?? scrubMessage(jobRun.error ?? 'The delivery failed', []),
      finished_at: new Date()
    });
  }
});

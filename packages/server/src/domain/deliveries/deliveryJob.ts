import type { PlannedTarget } from '../releases/db/releasesDatabase';
import { markRollbackSend, recordRollbackDelivery } from '../releases/rollbackHistory';
import { randomUUID } from 'node:crypto';
import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  DELIVERY_JOB_TYPE
} from '@hyllahq/api-types/deliveriesContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { AiConfig, WebhookConfig } from '../../config';
import { createLogger } from '../../utils/logger';
import { decryptSecret } from '../ai/aiEncryption';
import { exportChannel } from '../channels/channelExport';
import { type JobDefinition, LeaseLostError } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { canReadReleases, captureAccess, mayApproveRelease } from '../releases/releaseAccess';
import { policyApplies, publicationOf, targetVersion } from '../releases/publicationPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import { runAccess } from '../transfers/transferSupport';
import { reachAtStart } from '../transfers/runAuthority';
import type { DeliveryRunDb, DeliveryTargetDb } from './db/deliveriesDatabase';
import { DeliveryError, scrubMessage } from './deliveryErrors';
import { buildDeliveryFile, buildRollbackFile } from './deliveryOutput';
import { checkDelivery, type validateDelivery } from './deliveryValidation';
import type { DeliverySender } from './senders/deliverySender';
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

export type DeliverySenders = Record<'http' | 's3' | 'sftp', DeliverySender>;

export const defaultSenders: DeliverySenders = { http: sendHttp, s3: sendS3, sftp: sendSftp };

type Environment = {
  ai: Pick<AiConfig, 'encryption'>;
  webhooks: WebhookConfig;
  publicAppUrl?: string;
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
export const createDeliveryJob = (
  db: DatabaseAdapter,
  env: Environment,
  senders: DeliverySenders = defaultSenders
): JobDefinition<DeliveryPayload> => ({
  type: DELIVERY_JOB_TYPE,
  payloadSchema: deliveryPayloadSchema,
  handler: async context => {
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
    const saveOutcome = async (
      result: Pick<DeliveryRunDb, 'status' | 'error' | 'records' | 'bytes'>,
      store?: (tx: DatabaseAdapter) => Promise<string>
    ) => {
      await context.commitChunk(async tx => {
        const finishedAt = new Date();
        const fileId = store === undefined ? null : await store(tx);
        if (result.status === 'succeeded') {
          await recordRollbackDelivery(
            tx,
            target,
            started,
            delivered,
            rollback?.operations,
            finishedAt
          );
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
        return { checkpoint: null, done: 0 };
      });
    };

    try {
      const { access, userId, workspaceId } = await runAccess(
        db,
        target.workspace_id,
        target.owner_user_id,
        { reach: target.reach, token_grant: null }
      );
      const channel = await db.locales.getChannel(target.workspace_id, target.channel_code);
      if (channel === null) throw new PermanentJobError('The channel is gone');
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
      delivered = validation.accepted;
      const file =
        rollback === undefined
          ? buildDeliveryFile(
              delivered,
              target.format,
              channel.code,
              releaseId === null ? new Date() : started.created_at,
              target.output_template,
              { locale: target.locale, title: channel.label, publicAppUrl: env.publicAppUrl }
            )
          : buildRollbackFile(
              rollback.operations,
              target.format,
              started.id,
              releaseId!,
              target.output_template
            );

      const secret = target.method === 'file' ? null : secretOf(target, env);
      await context.commitChunk(async tx => {
        await markRollbackSend(tx, target, started.id, rollback?.generation);
        return { checkpoint: context.checkpoint, done: 0 };
      });
      context.signal.throwIfAborted();

      if (target.method !== 'file') {
        try {
          await senders[target.method]({
            config: target.config,
            secret: secret!,
            file,
            deliveryId: started.id,
            network: env.webhooks,
            signal: context.signal
          });
        } catch (error) {
          if (error instanceof DeliveryError) {
            throw new DeliveryError(scrubMessage(error.message, [secret!]), error.permanent);
          }
          throw new DeliveryError(
            scrubMessage((error as Error).message ?? 'The delivery failed', [secret!])
          );
        }
      }
      await saveOutcome(
        { status: 'succeeded', error: null, records: file.records, bytes: file.bytes.byteLength },
        target.method === 'file'
          ? tx => storeDeliveryFile(tx, { workspaceId, runId: context.runId, userId }, file)
          : undefined
      );
      return { records: file.records, bytes: file.bytes.byteLength };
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

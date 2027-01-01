import { ORPCError } from '@orpc/server';
import type { AiConfig, WebhookConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { decryptSecret } from '../ai/aiEncryption';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { DeliveryError, scrubMessage } from './deliveryErrors';
import { startDueFull } from '../liveDeliveries/dueFull';
import { settleLiveRun } from '../liveDeliveries/liveRun';
import type { DeliveryFile } from './deliveryOutput';
import { needsSecret, NO_LOCAL_FOLDER_MESSAGE } from './deliveryConfig';
import type { DeliverySender } from './senders/deliverySender';
import { sendHttp } from './senders/httpSender';
import { writeLocalFiles } from './senders/localSender';
import { sendS3 } from './senders/s3Sender';
import { sendSftp } from './senders/sftpSender';
import type { AssetUploaders } from './senders/assetUploader';
import { uploadToFolder } from './senders/localUploader';
import { uploadToS3 } from './senders/s3Uploader';
import { uploadOverSftp } from './senders/sftpUploader';

const logger = createLogger('deliveries');

export type DeliverySenders = Record<'http' | 's3' | 'sftp', DeliverySender>;

export const defaultSenders: DeliverySenders = { http: sendHttp, s3: sendS3, sftp: sendSftp };

export const defaultUploaders: AssetUploaders = {
  s3: uploadToS3,
  sftp: uploadOverSftp,
  local: uploadToFolder
};

export type DeliveryEnvironment = {
  ai: Pick<AiConfig, 'encryption'>;
  webhooks: WebhookConfig;
  publicAppUrl?: string;
  /** The folder the local method writes below; unset when there is no such method. */
  devDeliveryDir?: string | undefined;
  /** Replaces the hosts of Amazon, for tests. */
  amazonApiUrl?: string | undefined;
  /** Replaces the Merchant API and the token endpoint of Google, for tests. */
  merchantApiUrl?: string | undefined;
};

/** A message about a failure that is safe to store and show. */
export const messageOf = (error: unknown) => {
  if (error instanceof DeliveryError || error instanceof PermanentJobError) return error.message;
  // Errors about what the owner may export; written for the callers of the API
  if (error instanceof ORPCError) return error.message;
  logger.error('A delivery failed unexpectedly', error);
  return 'The delivery failed unexpectedly';
};

export const isPermanent = (error: unknown) =>
  error instanceof PermanentJobError ||
  error instanceof ORPCError ||
  (error instanceof DeliveryError && error.permanent);

const localFolderOf = (env: Pick<DeliveryEnvironment, 'devDeliveryDir'>) => {
  if (env.devDeliveryDir === undefined) throw new DeliveryError(NO_LOCAL_FOLDER_MESSAGE, true);
  return env.devDeliveryDir;
};

export const secretOf = (target: DeliveryTargetDb, env: Pick<DeliveryEnvironment, 'ai'>) => {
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

/** The credential a delivery needs, or null. Throws when the installation cannot deliver to it. */
export const prepareSend = (
  target: DeliveryTargetDb,
  env: Pick<DeliveryEnvironment, 'ai' | 'devDeliveryDir'>
) => {
  if (target.method === 'local') localFolderOf(env);
  return needsSecret(target.method) ? secretOf(target, env) : null;
};

/**
 * Sends the files of a run in order, and returns where they were written when that was on the disk
 * of the server. What it throws holds no credential.
 */
export const sendFiles = async (
  senders: DeliverySenders,
  method: keyof DeliverySenders | 'local',
  request: {
    target: DeliveryTargetDb;
    /** Null for a method that takes none. */
    secret: string | null;
    files: readonly DeliveryFile[];
    runId: string;
    env: DeliveryEnvironment;
    signal: AbortSignal;
  }
) => {
  const { target, secret, files, runId, env, signal } = request;
  if (method === 'local') {
    return writeLocalFiles({ root: localFolderOf(env), target, files, runId, signal });
  }
  try {
    for (const [index, file] of files.entries()) {
      await senders[method]({
        config: target.config,
        secret: secret ?? '',
        file,
        // A receiver ignores repeats by the id, so each file needs its own
        deliveryId: index === 0 ? runId : `${runId}-${index + 1}`,
        network: env.webhooks,
        signal
      });
    }
    return null;
  } catch (error) {
    if (error instanceof DeliveryError) {
      throw new DeliveryError(scrubMessage(error.message, [secret]), error.permanent);
    }
    throw new DeliveryError(
      scrubMessage((error as Error).message ?? 'The delivery failed', [secret])
    );
  }
};

/** Closes the delivery run of a job run that failed for good. */
export const failDeliveryRun = async (db: DatabaseAdapter, jobRun: JobRunDb) => {
  const run = await db.deliveries.getRunByJobRun(jobRun.id);
  if (run === null || run.status === 'succeeded' || run.status === 'failed') return;
  await db.core.transaction(async tx => {
    await tx.deliveries.updateRun({
      ...run,
      status: 'failed',
      error: run.error ?? scrubMessage(jobRun.error ?? 'The delivery failed', []),
      finished_at: new Date()
    });
    await settleLiveRun(tx, run.live_run_id);
    const target = await tx.deliveries.getTargetById(run.target_id);
    if (target !== null) await startDueFull(tx, target);
  });
};

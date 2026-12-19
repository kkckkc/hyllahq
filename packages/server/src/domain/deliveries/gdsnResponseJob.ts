import { GDSN_RESPONSE_JOB_TYPE } from '@hyllahq/api-types/deliveriesContract';
import SftpClient from 'ssh2-sftp-client';
import { z } from 'zod';
import type { AiConfig, WebhookConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { decryptSecret } from '../ai/aiEncryption';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { DeliveryError } from './deliveryErrors';
import { GdsnResponseError, MAX_RESPONSE_BYTES, parseGdsnResponse } from './gdsnResponse';
import { applyGdsnResponse } from './gdsnResponses';
import { withSftp } from './senders/sftpSender';

const logger = createLogger('gdsn-responses');

/** The files of one run; the rest are read by the next. */
const MAX_FILES = 100;

export type SftpFetcher = Pick<SftpClient, 'connect' | 'list' | 'get' | 'mkdir' | 'rename' | 'end'>;

type Environment = { ai: Pick<AiConfig, 'encryption'>; webhooks: WebhookConfig };

const payloadSchema = z.object({ target_id: z.string() });

/**
 * Reads the XML files a data pool has put in the response directory of a GDSN target. A file that
 * was read is moved to `processed/`, one that is not a response to `failed/`.
 */
export const createGdsnResponseJob = (
  db: DatabaseAdapter,
  env: Environment,
  createClient: () => SftpFetcher = () => new SftpClient()
): JobDefinition<z.infer<typeof payloadSchema>> => ({
  type: GDSN_RESPONSE_JOB_TYPE,
  payloadSchema,
  handler: async context => {
    const target = await db.deliveries.getTargetById(context.payload.target_id);
    const directory = target?.gdsn?.response_path?.replace(/\/+$/, '');
    if (target?.format !== 'gdsn_xml' || target.method !== 'sftp' || directory === undefined) {
      return { skipped: 'The target fetches no responses' };
    }
    if (target.secret_encrypted === null || !env.ai.encryption) {
      throw new PermanentJobError('The stored credential cannot be read');
    }
    const secret = decryptSecret(target.secret_encrypted, env.ai.encryption);
    const client = createClient();
    let read = 0;
    let failed = 0;
    try {
      await withSftp(
        { config: target.config, secret, network: env.webhooks, signal: context.signal },
        client,
        async () => {
          const files = (await client.list(directory || '/'))
            .filter(file => file.type === '-' && /\.xml$/i.test(file.name))
            .sort((a, b) => a.modifyTime - b.modifyTime)
            .slice(0, MAX_FILES);
          for (const file of files) {
            context.signal.throwIfAborted();
            const path = `${directory}/${file.name}`;
            let folder = 'processed';
            try {
              if (file.size > MAX_RESPONSE_BYTES) {
                throw new GdsnResponseError('The file is too large');
              }
              const answers = parseGdsnResponse(((await client.get(path)) as Buffer).toString());
              await db.core.transaction(tx => applyGdsnResponse(tx, target, answers));
              read++;
            } catch (error) {
              if (!(error instanceof GdsnResponseError)) throw error;
              logger.warn(`${file.name} is not a response: ${error.message}`);
              folder = 'failed';
              failed++;
            }
            await client.mkdir(`${directory}/${folder}`, true);
            // Pools may use a name again, which must not overwrite or block the earlier file
            await client.rename(path, `${directory}/${folder}/${Date.now()}-${file.name}`);
          }
        }
      );
    } catch (error) {
      if (error instanceof DeliveryError && error.permanent) {
        throw new PermanentJobError(error.message);
      }
      throw error;
    }
    return { read, failed };
  }
});

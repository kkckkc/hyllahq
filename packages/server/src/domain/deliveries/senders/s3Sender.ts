import http from 'node:http';
import https from 'node:https';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DeliveryError, scrubMessage } from '../deliveryErrors';
import { guardedLookup } from '../../../utils/safeFetch';
import { webhookUrlProblem } from '../../webhooks/webhookSender';
import type { DeliveryRequest, DeliverySender } from './deliverySender';

/** The part of the client a delivery uses, so that tests can replace it. */
export type S3Uploader = Pick<S3Client, 'send' | 'destroy'>;

/**
 * A client for the bucket of the target. Unless private networks are allowed, names are checked
 * when the connection is made, so an endpoint cannot resolve to the installation's own network.
 */
export const createDeliveryS3Client = ({
  config,
  secret,
  network
}: Pick<DeliveryRequest, 'config' | 'secret' | 'network'>): S3Uploader => {
  const agentOptions = network.allowPrivateNetworks ? {} : { lookup: guardedLookup };
  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    // Compatible services are mostly reached by path, not by a name per bucket
    forcePathStyle: config.endpoint !== undefined,
    credentials: { accessKeyId: config.access_key_id ?? '', secretAccessKey: secret },
    // Compatible services (R2, older MinIO) do not all accept the SDK's default checksums
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 1,
    requestHandler: {
      httpAgent: new http.Agent(agentOptions),
      httpsAgent: new https.Agent(agentOptions),
      connectionTimeout: network.timeoutMs,
      requestTimeout: Math.max(network.timeoutMs, 30_000)
    }
  });
};

type S3Error = { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };

/** What a failure of the bucket or the connection to it means, without the secret. */
export const s3Error = (error: unknown, secret: string) => {
  if (error instanceof DeliveryError) return error;
  const { name, message, $metadata } = error as S3Error;
  const status = $metadata?.httpStatusCode;
  if (status === undefined) {
    return new DeliveryError(
      scrubMessage(`The upload failed: ${message ?? name ?? 'unknown error'}`, [secret])
    );
  }
  return new DeliveryError(
    scrubMessage(`The bucket answered ${status}${name ? ` ${name}` : ''}`, [secret]),
    status >= 400 && status < 500 && status !== 408 && status !== 429
  );
};

/** Throws when the endpoint of the target may not be called. */
export const checkEndpoint = ({ config, network }: Pick<DeliveryRequest, 'config' | 'network'>) => {
  if (config.endpoint === undefined) return;
  const problem = webhookUrlProblem(config.endpoint, network);
  if (problem !== null) throw new DeliveryError(problem, true);
};

/** Uploads the file as an object, named by the prefix of the target and the name of the file. */
export const createS3Sender =
  (
    createClient: (request: DeliveryRequest) => S3Uploader = createDeliveryS3Client
  ): DeliverySender =>
  async request => {
    const { config, secret, file, signal } = request;
    checkEndpoint(request);
    const client = createClient(request);
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: `${config.prefix ?? ''}${file.name}`,
          Body: file.bytes,
          ContentType: file.contentType,
          ContentLength: file.bytes.byteLength
        }),
        { abortSignal: signal }
      );
    } catch (error) {
      throw s3Error(error, secret);
    } finally {
      client.destroy();
    }
  };

export const sendS3 = createS3Sender();

import type { S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { type AssetUploader, FileRefusedError } from './assetUploader';
import { checkEndpoint, createDeliveryS3Client, s3Error, type S3Uploader } from './s3Sender';

// Of the whole bucket or the account, and not of one object
const NOT_OF_THE_FILE = new Set([401, 403, 404, 408, 429]);

const isOfTheFile = (error: unknown) => {
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return status !== undefined && status >= 400 && status < 500 && !NOT_OF_THE_FILE.has(status);
};

/** Uploads files as objects, large ones in parts. An object is there only when it is complete. */
export const createS3Uploader =
  (
    createClient: (
      request: Parameters<typeof createDeliveryS3Client>[0]
    ) => S3Uploader = createDeliveryS3Client
  ): AssetUploader =>
  async ({ target: { config }, secret: stored, network, signal }, use) => {
    const secret = stored ?? '';
    checkEndpoint({ config, network });
    const client = createClient({ config, secret, network });
    try {
      await use(async ({ path, content_type }, content) => {
        signal.throwIfAborted();
        const upload = new Upload({
          client: client as S3Client,
          params: {
            Bucket: config.bucket,
            Key: `${config.prefix ?? ''}${path}`,
            Body: content,
            ContentType: content_type
          },
          // Several files are uploaded at a time already
          queueSize: 1
        });
        const stop = () => void upload.abort().catch(() => undefined);
        signal.addEventListener('abort', stop, { once: true });
        try {
          await upload.done();
        } catch (error) {
          const failure = s3Error(error, secret);
          throw isOfTheFile(error) ? new FileRefusedError(failure.message) : failure;
        } finally {
          signal.removeEventListener('abort', stop);
        }
      });
    } finally {
      client.destroy();
    }
  };

export const uploadToS3 = createS3Uploader();

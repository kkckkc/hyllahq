import { Readable, Transform } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { S3StorageConfig } from '../config';
import { assertSegment, FileNotFoundError, type FileStorage } from './fileStorage';

const isNotFound = (error: unknown) => {
  const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return name === 'NotFound' || name === 'NoSuchKey' || $metadata?.httpStatusCode === 404;
};

// DeleteObjects accepts at most 1000 keys per call
const DELETE_BATCH = 1000;

export const createS3Client = (config: S3StorageConfig) =>
  new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: config.credentials,
    // Compatible services (R2, older MinIO) do not all accept the SDK's default checksums
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });

/**
 * Keeps files in an S3-compatible bucket as <prefix>/<workspace>/<scope>/<name>. The client can be
 * given, for tests.
 */
export const createS3Storage = (
  config: S3StorageConfig,
  client: S3Client = createS3Client(config)
): FileStorage => {
  const Bucket = config.bucket;
  const prefix = config.keyPrefix === '' ? '' : `${config.keyPrefix}/`;

  const keyOf = (...segments: string[]) => {
    segments.forEach(assertSegment);
    return `${prefix}${segments.join('/')}`;
  };

  const exists = async (key: string) => {
    try {
      await client.send(new HeadObjectCommand({ Bucket, Key: key }));
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  };

  const storage: FileStorage = {
    read: async (workspaceId, scope, name) => {
      const Key = keyOf(workspaceId, scope, name);
      try {
        const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
        if (Body === undefined) throw new FileNotFoundError(Key);
        return Body.transformToWebStream() as ReadableStream<Uint8Array>;
      } catch (error) {
        if (isNotFound(error)) throw new FileNotFoundError(Key);
        throw error;
      }
    },
    exists: (workspaceId, scope, name) => exists(keyOf(workspaceId, scope, name)),
    write: async (workspaceId, scope, name, content) => {
      const Key = keyOf(workspaceId, scope, name);
      let size = 0;
      const counter = new Transform({
        transform: (chunk: Buffer, _, callback) => {
          size += chunk.byteLength;
          callback(null, chunk);
        }
      });
      const source = Readable.fromWeb(content as NodeReadableStream<Uint8Array>);
      // A failing source must reach the upload, which then aborts and leaves the old object
      source.on('error', error => counter.destroy(error));
      source.pipe(counter);
      // A multipart upload only becomes an object when it completes
      await new Upload({ client, params: { Bucket, Key, Body: counter } }).done();
      return { size };
    },
    delete: async (workspaceId, scope, name) => {
      await client.send(new DeleteObjectCommand({ Bucket, Key: keyOf(workspaceId, scope, name) }));
    },
    deleteAll: async (workspaceId, scope) => {
      // The trailing slash keeps 'assets' from matching 'assets-old'
      const listPrefix = `${keyOf(workspaceId, scope)}/`;
      let ContinuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket,
            Prefix: listPrefix,
            ContinuationToken,
            MaxKeys: DELETE_BATCH
          })
        );
        const Objects = (page.Contents ?? []).flatMap(({ Key }) => (Key ? [{ Key }] : []));
        if (Objects.length > 0) {
          await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken !== undefined);
    }
  };

  if (config.presign.enabled) {
    storage.presignDownload = (workspaceId, scope, name, { contentDisposition, contentType }) =>
      getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: keyOf(workspaceId, scope, name),
          ResponseContentType: contentType,
          ResponseContentDisposition: contentDisposition
        }),
        { expiresIn: config.presign.ttlSeconds }
      );
  }

  return storage;
};

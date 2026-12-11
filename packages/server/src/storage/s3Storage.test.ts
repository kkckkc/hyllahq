import {
  DeleteObjectsCommand,
  type GetObjectCommand,
  ListObjectsV2Command,
  type S3Client
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { S3StorageConfig } from '../config';
import { FileNotFoundError } from './fileStorage';
import { createS3Client, createS3Storage } from './s3Storage';

const config = (overrides: Partial<S3StorageConfig> = {}): S3StorageConfig => ({
  driver: 's3',
  bucket: 'files',
  region: 'eu-north-1',
  endpoint: 'http://localhost:9000',
  keyPrefix: 'prod',
  credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
  forcePathStyle: true,
  presign: { enabled: false, ttlSeconds: 300 },
  ...overrides
});

/** A client that records commands and answers them with the given function. */
const fakeClient = (answer: (command: unknown) => unknown) => {
  const sent: unknown[] = [];
  const client = {
    send: async (command: unknown) => {
      sent.push(command);
      return answer(command);
    }
  } as unknown as S3Client;
  return { client, sent };
};

describe('createS3Storage', () => {
  it('maps a missing object to FileNotFoundError, with the prefixed key', async () => {
    const { client } = fakeClient(() => {
      throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
    });
    const storage = createS3Storage(config(), client);

    await expect(storage.read('ws', 'assets', 'a')).rejects.toThrow(FileNotFoundError);
    await expect(storage.read('ws', 'assets', 'a')).rejects.toThrow('prod/ws/assets/a');
  });

  it('lists with a trailing slash and deletes every page in batches', async () => {
    let page = 0;
    const { client, sent } = fakeClient(command => {
      if (command instanceof ListObjectsV2Command) {
        page += 1;
        return page === 1
          ? {
              Contents: [{ Key: 'prod/ws/assets/a' }],
              IsTruncated: true,
              NextContinuationToken: 't'
            }
          : { Contents: [{ Key: 'prod/ws/assets/b' }], IsTruncated: false };
      }
      return {};
    });

    await createS3Storage(config(), client).deleteAll('ws', 'assets');

    const lists = sent.filter(c => c instanceof ListObjectsV2Command);
    expect(lists.map(c => (c as ListObjectsV2Command).input.Prefix)).toEqual([
      'prod/ws/assets/',
      'prod/ws/assets/'
    ]);
    expect((lists[1] as ListObjectsV2Command).input.ContinuationToken).toBe('t');
    const deletes = sent.filter(c => c instanceof DeleteObjectsCommand) as DeleteObjectsCommand[];
    expect(deletes.map(c => c.input.Delete?.Objects)).toEqual([
      [{ Key: 'prod/ws/assets/a' }],
      [{ Key: 'prod/ws/assets/b' }]
    ]);
  });

  it('uses no prefix when none is set', async () => {
    const { client, sent } = fakeClient(() => ({ Body: undefined }));
    await createS3Storage(config({ keyPrefix: '' }), client)
      .read('ws', 'assets', 'a')
      .catch(() => undefined);

    expect((sent[0] as GetObjectCommand).input.Key).toBe('ws/assets/a');
  });

  it('rejects bad path segments', async () => {
    const storage = createS3Storage(config(), fakeClient(() => ({})).client);

    await expect(storage.delete('ws', 'assets', '../x')).rejects.toThrow('Invalid');
  });

  it('offers pre-signed downloads only when enabled', async () => {
    const off = createS3Storage(config(), createS3Client(config()));
    const on = createS3Storage(
      config({ presign: { enabled: true, ttlSeconds: 60 } }),
      createS3Client(config())
    );

    expect(off.presignDownload).toBeUndefined();
    const url = new URL(
      await on.presignDownload!('ws', 'assets', 'a', {
        contentType: 'image/png',
        contentDisposition: 'attachment; filename="a.png"'
      })
    );
    expect(url.pathname).toBe('/files/prod/ws/assets/a');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('response-content-type')).toBe('image/png');
    expect(url.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="a.png"'
    );
  });
});

import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bytesOf, FileNotFoundError, type FileStorage, streamOf } from './fileStorage';
import { createFsStorage } from './fsStorage';
import { createMemoryStorage } from './memoryStorage';
import { createS3Storage } from './s3Storage';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const storages: [string, () => Promise<FileStorage>][] = [
  [
    'fs',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'hyllahq-storage-'));
      roots.push(root);
      return createFsStorage(root);
    }
  ],
  ['memory', async () => createMemoryStorage()]
];

// Runs against a real S3-compatible service, such as the S3Mock of docker-compose.yml, when
// TEST_S3_ENDPOINT is set; the bucket must exist. Each test gets its own key prefix.
const s3Endpoint = process.env['TEST_S3_ENDPOINT'];
if (s3Endpoint !== undefined) {
  storages.push([
    's3',
    async () =>
      createS3Storage({
        driver: 's3',
        bucket: process.env['TEST_S3_BUCKET'] ?? 'hyllahq-test',
        region: 'us-east-1',
        endpoint: s3Endpoint,
        keyPrefix: `contract-${randomUUID()}`,
        credentials: {
          accessKeyId: process.env['TEST_S3_ACCESS_KEY_ID'] ?? 'hyllahq',
          secretAccessKey: process.env['TEST_S3_SECRET_ACCESS_KEY'] ?? 'hyllahq-secret'
        },
        forcePathStyle: true,
        presign: { enabled: false, ttlSeconds: 300 }
      })
  ]);
}

const bytes = (text: string) => streamOf(new TextEncoder().encode(text));
const text = async (content: Promise<ReadableStream<Uint8Array>>) =>
  new TextDecoder().decode(await bytesOf(await content));

/** A stream that yields the chunks, then fails. */
const failing = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start: controller => {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.error(new Error('Upload aborted'));
    }
  });

describe.each(storages)('%s file storage', (_, createStorage) => {
  it('reads back what was written', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('hello'));

    expect(await text(storage.read('ws', 'assets', 'a'))).toBe('hello');
    expect(await storage.exists('ws', 'assets', 'a')).toBe(true);
  });

  it('replaces a file', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('old'));
    await storage.write('ws', 'assets', 'a', bytes('new'));

    expect(await text(storage.read('ws', 'assets', 'a'))).toBe('new');
  });

  it('reports a missing file', async () => {
    const storage = await createStorage();

    expect(await storage.exists('ws', 'assets', 'missing')).toBe(false);
    await expect(storage.read('ws', 'assets', 'missing')).rejects.toBeInstanceOf(FileNotFoundError);
  });

  it('deletes a file, and a missing file without error', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('content'));

    await storage.delete('ws', 'assets', 'a');
    await storage.delete('ws', 'assets', 'a');

    expect(await storage.exists('ws', 'assets', 'a')).toBe(false);
  });

  it('deletes all files in a scope and nothing else', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('1'));
    await storage.write('ws', 'assets', 'b', bytes('2'));
    await storage.write('ws', 'assets-old', 'a', bytes('3'));
    await storage.write('other', 'assets', 'a', bytes('4'));

    await storage.deleteAll('ws', 'assets');
    await storage.deleteAll('ws', 'never-written');

    expect(await storage.exists('ws', 'assets', 'a')).toBe(false);
    expect(await storage.exists('ws', 'assets', 'b')).toBe(false);
    expect(await storage.exists('ws', 'assets-old', 'a')).toBe(true);
    expect(await storage.exists('other', 'assets', 'a')).toBe(true);
  });

  it('writes a stream of many chunks and reports its size', async () => {
    const storage = await createStorage();
    const parts = Array.from({ length: 100 }, (_, index) => `${index},`);
    const content = new ReadableStream<Uint8Array>({
      start: controller => {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      }
    });

    const { size } = await storage.write('ws', 'assets', 'a', content);

    expect(await text(storage.read('ws', 'assets', 'a'))).toBe(parts.join(''));
    expect(size).toBe(parts.join('').length);
  });

  it('keeps the old content when the stream fails', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('old'));

    await expect(storage.write('ws', 'assets', 'a', failing('ne', 'w'))).rejects.toThrow(
      'Upload aborted'
    );
    await expect(storage.write('ws', 'assets', 'b', failing('x'))).rejects.toThrow(
      'Upload aborted'
    );

    expect(await text(storage.read('ws', 'assets', 'a'))).toBe('old');
    expect(await storage.exists('ws', 'assets', 'b')).toBe(false);
  });

  it('does not share buffers with callers', async () => {
    const storage = await createStorage();
    const content = new TextEncoder().encode('abc');
    await storage.write('ws', 'assets', 'a', streamOf(content));
    content[0] = 0;
    (await bytesOf(await storage.read('ws', 'assets', 'a')))[1] = 0;

    expect(await text(storage.read('ws', 'assets', 'a'))).toBe('abc');
  });

  it.each(['', '.', '..', 'a/b', 'a\\b', 'a\0b'])('rejects the segment %j', async segment => {
    const storage = await createStorage();

    await expect(storage.write('ws', 'assets', segment, bytes('x'))).rejects.toThrow(
      'Invalid file storage path segment'
    );
    await expect(storage.read(segment, 'assets', 'a')).rejects.toThrow('Invalid');
    await expect(storage.deleteAll('ws', segment)).rejects.toThrow('Invalid');
  });
});

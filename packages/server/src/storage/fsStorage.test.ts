import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { streamOf } from './fileStorage';
import { createFsStorage } from './fsStorage';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hyllahq-fs-storage-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('createFsStorage', () => {
  it('lays files out by workspace, scope and name, leaving no temporary files', async () => {
    const storage = createFsStorage(root);
    await storage.write('ws', 'assets', 'a', streamOf(new TextEncoder().encode('one')));
    await storage.write('ws', 'assets', 'a', streamOf(new TextEncoder().encode('two')));

    expect(await readFile(join(root, 'ws', 'assets', 'a'), 'utf8')).toBe('two');
    expect(await readdir(join(root, 'ws', 'assets'))).toEqual(['a']);
  });

  it('normalizes the base directory', async () => {
    const storage = createFsStorage(join(root, 'nested', '..', 'files'));
    await storage.write('ws', 'assets', 'a', streamOf(new Uint8Array([1, 2])));

    expect([...(await readFile(join(root, 'files', 'ws', 'assets', 'a')))]).toEqual([1, 2]);
  });

  it('leaves no temporary file when the stream fails', async () => {
    const storage = createFsStorage(root);
    const failing = new ReadableStream<Uint8Array>({
      start: controller => {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.error(new Error('Upload aborted'));
      }
    });

    await expect(storage.write('ws', 'assets', 'a', failing)).rejects.toThrow('Upload aborted');

    expect(await readdir(join(root, 'ws', 'assets'))).toEqual([]);
  });
});

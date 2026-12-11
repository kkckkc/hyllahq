import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileNotFoundError, type FileStorage } from './fileStorage';
import { createFsStorage } from './fsStorage';
import { createMemoryStorage } from './memoryStorage';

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

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (content: Uint8Array) => new TextDecoder().decode(content);

describe.each(storages)('%s file storage', (_, createStorage) => {
  it('reads back what was written', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('hello'));

    expect(text(await storage.read('ws', 'assets', 'a'))).toBe('hello');
    expect(await storage.exists('ws', 'assets', 'a')).toBe(true);
  });

  it('replaces a file', async () => {
    const storage = await createStorage();
    await storage.write('ws', 'assets', 'a', bytes('old'));
    await storage.write('ws', 'assets', 'a', bytes('new'));

    expect(text(await storage.read('ws', 'assets', 'a'))).toBe('new');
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

  it('does not share buffers with callers', async () => {
    const storage = await createStorage();
    const content = bytes('abc');
    await storage.write('ws', 'assets', 'a', content);
    content[0] = 0;
    (await storage.read('ws', 'assets', 'a'))[1] = 0;

    expect(text(await storage.read('ws', 'assets', 'a'))).toBe('abc');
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

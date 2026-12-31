import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { type LocalTarget, writeLocalFiles } from './localSender';

let base: string;
let root: string;
let outside: string;

const file = (name: string, text = 'content') => ({
  name,
  contentType: 'text/plain',
  bytes: Buffer.from(text),
  records: 1
});

const target = (path?: string, id = 't1'): LocalTarget => ({
  id,
  workspace_id: 'default',
  channel_code: 'web',
  config: path === undefined ? {} : { path }
});

const write = (to: LocalTarget, files = [file('a.json')], signal = new AbortController().signal) =>
  writeLocalFiles({ root, target: to, files, runId: 'run', signal });

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'hyllahq-sender-')));
  root = join(base, 'not', 'there', 'yet');
  outside = join(base, 'outside');
  await mkdir(outside);
});

afterEach(() => rm(base, { recursive: true, force: true }));

it('makes missing folders, and one for each target that names none', async () => {
  const first = await write(target());
  const second = await write(target(undefined, 't2'));
  expect(first).toBe(join(root, 'targets/default/web/t1/a.json'));
  expect(second).toBe(join(root, 'targets/default/web/t2/a.json'));
  expect(await write(target('shop/files'))).toBe(join(root, 'shop/files/a.json'));
  expect(await readFile(first, 'utf8')).toBe('content');
});

it('replaces a file, returns the folder of several, and leaves nothing half written', async () => {
  await write(target('shop'), [file('a.json', 'old')]);
  await writeFile(join(root, 'shop/a.json.run.part'), 'cut off');
  const folder = await write(target('shop'), [file('a.json', 'new'), file('b.json')]);
  expect(folder).toBe(join(root, 'shop'));
  expect((await readdir(folder)).sort()).toEqual(['a.json', 'b.json']);
  expect(await readFile(join(folder, 'a.json'), 'utf8')).toBe('new');
});

it('follows a link of the installation, but none below it', async () => {
  await mkdir(join(base, 'not', 'there'), { recursive: true });
  const real = join(base, 'real');
  await mkdir(real);
  await symlink(real, root);
  expect(await write(target('shop'))).toBe(join(real, 'shop/a.json'));

  await symlink(outside, join(real, 'linked'));
  await expect(write(target('linked'))).rejects.toMatchObject({
    permanent: true,
    message: expect.stringContaining('symbolic link')
  });
  await expect(write(target('linked/deeper'))).rejects.toThrow('symbolic link');
  expect(await readdir(outside)).toEqual([]);
});

it('replaces a link in place of the file, and of what was cut off', async () => {
  const secret = join(outside, 'secret');
  await writeFile(secret, 'untouched');
  await mkdir(join(root, 'shop'), { recursive: true });
  await symlink(secret, join(root, 'shop/a.json'));
  await symlink(secret, join(root, 'shop/a.json.run.part'));
  await write(target('shop'));
  expect(await readFile(secret, 'utf8')).toBe('untouched');
  expect(await readFile(join(root, 'shop/a.json'), 'utf8')).toBe('content');
});

it.each(['../a.json', 'a/b.json', '..', ''])('refuses the file name %j', async name => {
  await expect(write(target('shop'), [file(name)])).rejects.toThrow('name of the file');
});

it.each(['../outside', '/etc', 'shop/..'])('refuses the stored folder %j', async path => {
  await expect(write(target(path))).rejects.toThrow('folder of the target');
  expect(await readdir(outside)).toEqual([]);
});

it('tells what is in the way', async () => {
  await mkdir(join(root, 'shop/a.json'), { recursive: true });
  await writeFile(join(root, 'taken'), '');
  await expect(write(target('shop'))).rejects.toMatchObject({
    permanent: true,
    message: `Cannot write to ${join(root, 'shop/a.json')}: a folder is in the way of the file`
  });
  expect(await readdir(join(root, 'shop'))).toEqual(['a.json']);
  await expect(write(target('taken'))).rejects.toThrow('a file is in the way');
});

it.skipIf(process.getuid?.() === 0)('tells that it may not write', async () => {
  await mkdir(join(root, 'shop'), { recursive: true });
  await chmod(join(root, 'shop'), 0o500);
  await expect(write(target('shop'))).rejects.toMatchObject({
    permanent: true,
    message: expect.stringMatching(/^Cannot write to .*shop.*: permission denied$/)
  });
});

it('stops with the job', async () => {
  await expect(write(target('shop'), [file('a.json')], AbortSignal.abort())).rejects.toThrow(
    'The delivery was stopped'
  );
  expect(await readdir(join(root, 'shop'))).toEqual([]);
});

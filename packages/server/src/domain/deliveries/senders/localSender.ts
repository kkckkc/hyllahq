import { lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';
import { OWN_FOLDERS } from '../deliveryConfig';
import { DeliveryError } from '../deliveryErrors';
import type { DeliveryFile } from '../deliveryOutput';

export type LocalTarget = Pick<DeliveryTargetDb, 'id' | 'workspace_id' | 'channel_code' | 'config'>;

const REASONS: Record<string, string> = {
  EACCES: 'permission denied',
  EPERM: 'permission denied',
  EROFS: 'the disk is read-only',
  ENOTDIR: 'a file is in the way of the folder',
  EEXIST: 'a file is in the way of the folder',
  EISDIR: 'a folder is in the way of the file',
  ENOSPC: 'the disk is full'
};

// These do not change by themselves
const PERMANENT = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EEXIST', 'EISDIR']);

export const localError = (error: unknown, path: string, signal: AbortSignal) => {
  if (error instanceof DeliveryError) return error;
  if (signal.aborted) return new DeliveryError('The delivery was stopped');
  const code = (error as NodeJS.ErrnoException).code ?? '';
  const reason = REASONS[code] ?? (code || 'unknown error');
  return new DeliveryError(`Cannot write to ${path}: ${reason}`, PERMANENT.has(code));
};

/** The folders below the one of the installation that the files of a target go in. */
export const segmentsOf = ({ id, workspace_id, channel_code, config }: LocalTarget) =>
  config.path?.split('/') ?? [OWN_FOLDERS, workspace_id, channel_code, id];

const isPlainName = (name: string) =>
  name !== '' && name !== '.' && name !== '..' && !/[\\\0]/.test(name) && basename(name) === name;

/** Makes the folder and goes into it, but not through a link, which could lead anywhere. */
const enterFolder = async (parent: string, name: string) => {
  const path = join(parent, name);
  await mkdir(path).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const found = await lstat(path);
  if (found.isSymbolicLink()) {
    throw new DeliveryError(`Cannot write to ${path}: it is a symbolic link`, true);
  }
  if (!found.isDirectory()) {
    throw new DeliveryError(`Cannot write to ${path}: ${REASONS['ENOTDIR']}`, true);
  }
  return path;
};

/** Makes the folders below the one of the installation, and returns the path of the last. */
export const enterFolders = async (
  root: string,
  segments: readonly string[],
  signal: AbortSignal
) => {
  let path = root;
  try {
    if (segments.some(name => !isPlainName(name))) {
      throw new DeliveryError('The folder of the target is not valid', true);
    }
    await mkdir(root, { recursive: true });
    let folder = await realpath(root);
    for (const name of segments) {
      path = join(folder, name);
      folder = await enterFolder(folder, name);
    }
    return folder;
  } catch (error) {
    throw localError(error, path, signal);
  }
};

/**
 * Writes the files of a delivery below the folder of the installation, and returns the path of the
 * file, or of the folder when there are several. A file is written under a temporary name and
 * renamed when complete, so that nobody picks up half of it.
 */
export const writeLocalFiles = async ({
  root,
  target,
  files,
  runId,
  signal
}: {
  root: string;
  target: LocalTarget;
  files: readonly DeliveryFile[];
  runId: string;
  signal: AbortSignal;
}): Promise<string> => {
  let path = root;
  try {
    const folder = await enterFolders(root, segmentsOf(target), signal);
    for (const file of files) {
      signal.throwIfAborted();
      if (!isPlainName(file.name)) {
        throw new DeliveryError('The name of the file is not valid', true);
      }
      path = join(folder, file.name);
      const part = `${path}.${runId}.part`;
      try {
        // One left by a run that was cut off
        await rm(part, { force: true });
        await writeFile(part, file.bytes, { flag: 'wx', signal });
        // Replaces a link of that name, instead of writing to what it points to
        await rename(part, path);
      } catch (error) {
        await rm(part, { force: true }).catch(() => undefined);
        throw error;
      }
    }
    return files.length === 1 ? path : folder;
  } catch (error) {
    throw localError(error, path, signal);
  }
};

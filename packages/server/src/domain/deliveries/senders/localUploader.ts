import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { NO_LOCAL_FOLDER_MESSAGE } from '../deliveryConfig';
import { DeliveryError } from '../deliveryErrors';
import { type AssetUploader, FileRefusedError } from './assetUploader';
import { enterFolders, localError, segmentsOf } from './localSender';

// Of the one file, and not of the folder or the disk
const OF_THE_FILE = new Set(['EISDIR', 'ENAMETOOLONG']);

/** Writes files below the folder of the installation, under a temporary name until complete. */
export const uploadToFolder: AssetUploader = async ({ target, localRoot, runId, signal }, use) => {
  if (localRoot === undefined) throw new DeliveryError(NO_LOCAL_FOLDER_MESSAGE, true);
  const folder = await enterFolders(
    localRoot,
    [...segmentsOf(target), ...target.assets_folder.split('/')],
    signal
  );
  await use(async ({ path }, content) => {
    const name = join(folder, basename(path));
    const part = `${name}.${runId}.part`;
    try {
      await rm(part, { force: true });
      await pipeline(content, createWriteStream(part, { flags: 'wx' }), { signal });
      await rename(part, name);
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined);
      const failure = localError(error, name, signal);
      throw OF_THE_FILE.has((error as NodeJS.ErrnoException).code ?? '')
        ? new FileRefusedError(failure.message)
        : failure;
    }
  });
};

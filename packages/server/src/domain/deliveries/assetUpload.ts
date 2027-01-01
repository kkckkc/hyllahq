import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { dateOf } from '@hyllahq/api-types/assetRights';
import type { AssetProblem } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { batchesOf, readBatches } from '../../utils/batches';
import { createLogger } from '../../utils/logger';
import { mapLimited } from '../../utils/mapLimited';
import { AssetFileError, type AssetFileReader } from '../assets/assetFileReader';
import type { SentAsset } from '../channels/exportAssets';
import { ContinueJobError } from '../jobs/jobRetry';
import { fingerprint } from '../releases/fingerprint';
import type { ReferredFile } from './assetValues';
import type { DeliveryRunDb, DeliveryTargetDb } from './db/deliveriesDatabase';
import { DeliveryError } from './deliveryErrors';
import {
  type AssetUploader,
  FileRefusedError,
  type PutFile,
  type UploadRequest
} from './senders/assetUploader';

const logger = createLogger('deliveries');

/** How many files are uploaded before it is saved that they are there. */
const BATCH = 20;
const AT_A_TIME = 4;

/** Where the files of a target go; those that went elsewhere before have to be uploaded there too. */
export const placeOf = (
  { method, config }: Pick<DeliveryTargetDb, 'method' | 'config'>,
  localRoot: string | undefined
) => {
  const { endpoint, region, bucket, prefix, host, port, username, path } = config;
  return fingerprint(
    method === 's3'
      ? [method, endpoint, region, bucket, prefix]
      : method === 'sftp'
        ? [method, host, port, username, path]
        : [method, localRoot, path]
  );
};

/** The rows without the assets whose rights ended since they were made. */
export const withoutExpired = async <T extends { assets?: SentAsset[] }>(
  db: DatabaseAdapter,
  workspaceId: string,
  rows: readonly T[],
  today = dateOf(new Date())
): Promise<T[]> => {
  const ids = new Set(rows.flatMap(({ assets = [] }) => assets.map(({ id }) => id)));
  const expired = new Set(
    (await readBatches(ids, batch => db.assets.getAssets(workspaceId, batch)))
      .filter(({ expires_at }) => expires_at !== null && expires_at < today)
      .map(({ id }) => id)
  );
  return rows.map(row =>
    row.assets?.some(({ id }) => expired.has(id))
      ? { ...row, assets: row.assets.filter(({ id }) => !expired.has(id)) }
      : row
  );
};

/** The content, which fails at its end when it is not what it was when the row was made. */
async function* checked(
  content: ReadableStream<Uint8Array>,
  sha256: string | null,
  failed: (problem: AssetProblem) => void
) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of content) {
      hash.update(chunk);
      yield chunk;
    }
  } catch (error) {
    failed('unreadable');
    throw error;
  }
  if (sha256 !== null && hash.digest('hex') !== sha256) {
    failed('changed');
    throw new AssetFileError('changed', 'The file is not the one that was to be sent');
  }
}

export type UploadCounts = Pick<
  DeliveryRunDb,
  'assets_uploaded' | 'assets_bytes' | 'assets_skipped' | 'assets_failed'
>;

export type AssetUpload = {
  db: DatabaseAdapter;
  request: UploadRequest;
  /** The run, with what its earlier attempts uploaded. */
  run: DeliveryRunDb;
  /** The folder below that of the data file. */
  folder: string;
  files: readonly ReferredFile[];
  open: AssetFileReader;
  uploader: AssetUploader;
  /** When to stop and go on in another attempt, as a time. */
  deadline: number;
  save: (store: (tx: DatabaseAdapter) => Promise<void>) => Promise<void>;
  /** Told the numbers once they are saved. */
  counted: (counts: UploadCounts) => void;
};

/**
 * Uploads the files that the target does not have yet, and returns what is wrong with those that
 * could not be, by their names. What is uploaded is saved as it goes, so that another attempt goes on
 * from there. Throws when nothing can be uploaded, and a `ContinueJobError` when it takes too long.
 */
export const uploadAssetFiles = async ({
  db,
  request,
  run,
  folder,
  files,
  open,
  uploader,
  deadline,
  save,
  counted
}: AssetUpload): Promise<ReadonlyMap<string, AssetProblem>> => {
  const { target, signal } = request;
  const place = placeOf(target, request.localRoot);
  const pathOf = ({ name }: ReferredFile) => `${folder}/${name}`;
  const there = new Map(
    (await db.deliveries.listAssetFiles(target.id, place)).map(file => [file.path, file])
  );
  const problems = new Map<string, AssetProblem>();
  let counts: UploadCounts = {
    assets_uploaded: run.assets_uploaded,
    assets_bytes: run.assets_bytes,
    assets_skipped: files.filter(file => {
      const known = there.get(pathOf(file));
      return known !== undefined && known.run_id !== run.id;
    }).length,
    assets_failed: 0
  };
  const store = async (uploaded: readonly ReferredFile[]) => {
    const next = {
      ...counts,
      assets_uploaded: counts.assets_uploaded + uploaded.length,
      assets_bytes: counts.assets_bytes + uploaded.reduce((total, file) => total + file.size, 0),
      assets_failed: problems.size
    };
    await save(async tx => {
      await tx.deliveries.saveAssetFiles(
        uploaded.map(file => ({
          target_id: target.id,
          path: pathOf(file),
          place,
          size: file.size,
          run_id: run.id,
          uploaded_at: new Date()
        }))
      );
      await tx.deliveries.updateRun({ ...run, ...next });
    });
    counts = next;
    counted(next);
  };

  const missing = files.filter(file => !there.has(pathOf(file)));
  if (missing.length === 0) {
    await store([]);
    return problems;
  }

  /** What ended the connection; the files after it are not tried. */
  let broken: { error: unknown } | undefined;
  let late = false;
  let done = 0;

  const upload = async (put: PutFile, file: ReferredFile): Promise<AssetProblem | null> => {
    let problem: AssetProblem | null = null;
    const once = async () => {
      const content = Readable.from(
        checked(await open(target.workspace_id, file), file.sha256, found => {
          problem = found;
        }),
        { objectMode: false }
      );
      try {
        await put({ path: pathOf(file), content_type: file.content_type }, content);
      } finally {
        content.destroy();
      }
    };
    for (let attempt = 1; ; attempt++) {
      try {
        await once();
        return null;
      } catch (error) {
        const { message } = error as Error;
        if (error instanceof AssetFileError) problem = error.problem;
        if (problem === null && !(error instanceof FileRefusedError)) throw error;
        if (problem === null && attempt === 1) continue;
        logger.warn(`Could not upload ${file.name} for target ${target.id}: ${message}`);
        return problem ?? 'refused';
      }
    }
  };

  const uploadAll = async (put: PutFile) => {
    for (const batch of batchesOf(missing, BATCH)) {
      const uploaded: ReferredFile[] = [];
      let refused = 0;
      await mapLimited(batch, AT_A_TIME, async file => {
        if (broken !== undefined || late || signal.aborted) return;
        // Another attempt is worth it only if this one got somewhere
        if (Date.now() > deadline && done + uploaded.length > 0) {
          late = true;
          return;
        }
        try {
          const problem = await upload(put, file);
          if (problem === null) uploaded.push(file);
          else problems.set(file.name, problem);
          if (problem === 'refused') refused += 1;
        } catch (error) {
          broken ??= { error };
        }
      });
      await store(uploaded);
      done += uploaded.length;
      if (broken !== undefined) throw broken.error;
      if (late) throw new ContinueJobError('There are more files to upload');
      const nothingYet = counts.assets_uploaded + counts.assets_skipped === 0;
      if (refused === batch.length && (batch.length > 1 || nothingYet)) {
        throw new DeliveryError('The destination does not take the files of assets');
      }
    }
  };

  // An uploader takes what is thrown for a failure of its connection, which other errors are not
  let other: { error: unknown } | undefined;
  await uploader(request, async put => {
    try {
      await uploadAll(put);
    } catch (error) {
      if (broken?.error === error) throw error;
      other = { error };
    }
  });
  if (other !== undefined) throw other.error;
  return problems;
};

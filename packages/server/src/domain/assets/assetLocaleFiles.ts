import { createHash, randomUUID } from 'node:crypto';
import { LOCALE_FILE_KINDS, type LocaleFile } from '@hyllahq/api-types/assetsContract';
import type { DatabaseAdapter } from '../../db/database';
import { type FileStorage, streamOf } from '../../storage/fileStorage';
import { AssetUploadError, createIngest, tooLarge } from './assetIngest';
import { deleteStoredFiles, letGoOfFiles } from './retiredFiles';
import type { AssetLocaleFileDb, LocaleFilePurpose } from './db/assetsDatabase';

/** Where the captions and language versions of assets are kept, by their file key. */
export const LOCALE_FILE_SCOPE = 'asset-locale-files';

/** A caption is text; this is far more than a feature film needs. */
export const MAX_CAPTION_BYTES = 2 * 1024 * 1024;

export const CONTENT_TYPES: Record<LocaleFilePurpose, string> = {
  caption: 'text/vtt',
  version: 'application/pdf'
};

/** The name of a locale file that was sent without one. */
export const defaultLocaleFileName = (
  assetName: string,
  purpose: LocaleFilePurpose,
  locale: string
) => `${assetName}.${locale}.${purpose === 'caption' ? 'vtt' : 'pdf'}`;

export const toLocaleFile = (file: AssetLocaleFileDb): LocaleFile => ({
  purpose: file.purpose,
  locale: file.locale,
  name: file.name,
  size: file.size,
  created_at: file.created_at.toISOString()
});

/** Removes the files of locale files; a failure is logged, as the records are gone already. */
export const removeLocaleFiles = async (
  storage: FileStorage,
  workspaceId: string,
  files: readonly Pick<AssetLocaleFileDb, 'file_key'>[]
) => {
  await deleteStoredFiles(
    storage,
    workspaceId,
    files.map(({ file_key }) => ({ scope: LOCALE_FILE_SCOPE, file_key }))
  );
};

/** As `removeLocaleFiles`, for an asset that stays, whose files a release may still send. */
export const removeReplacedLocaleFiles = (
  db: DatabaseAdapter,
  storage: FileStorage,
  workspaceId: string,
  files: readonly Pick<AssetLocaleFileDb, 'asset_id' | 'file_key'>[]
) =>
  letGoOfFiles(
    db,
    storage,
    workspaceId,
    files.map(({ asset_id, file_key }) => ({ asset_id, scope: LOCALE_FILE_SCOPE, file_key }))
  );

/** Reads a body of at most `maxBytes`, failing as soon as it is larger. */
const readLimited = async (body: ReadableStream<Uint8Array>, maxBytes: number) => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw tooLarge(maxBytes);
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

/** Whether the bytes are a WebVTT file: UTF-8, with or without a byte order mark. */
export const isWebVtt = (bytes: Uint8Array) => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  return /^﻿?WEBVTT(?:[ \t\r\n]|$)/.test(text);
};

type Stored = Pick<AssetLocaleFileDb, 'file_key' | 'content_type' | 'size' | 'sha256'>;

/** Streams the upload into storage under a new key, refusing what is not what the purpose takes. */
const store = async (
  storage: FileStorage,
  workspaceId: string,
  purpose: LocaleFilePurpose,
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Stored> => {
  const fileKey = randomUUID();
  if (purpose === 'caption') {
    const bytes = await readLimited(body, Math.min(maxBytes, MAX_CAPTION_BYTES));
    if (bytes.byteLength === 0) throw new AssetUploadError(400, 'The file is empty');
    if (!isWebVtt(bytes)) {
      throw new AssetUploadError(
        415,
        'A caption must be a WebVTT file: UTF-8 text starting with WEBVTT'
      );
    }
    await storage.write(workspaceId, LOCALE_FILE_SCOPE, fileKey, streamOf(bytes));
    return {
      file_key: fileKey,
      content_type: CONTENT_TYPES.caption,
      size: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex')
    };
  }
  const ingest = createIngest(maxBytes);
  await storage.write(workspaceId, LOCALE_FILE_SCOPE, fileKey, body.pipeThrough(ingest.transform));
  const { size, sha256, contentType } = ingest.result();
  if (contentType !== 'application/pdf') {
    await removeLocaleFiles(storage, workspaceId, [{ file_key: fileKey }]);
    throw new AssetUploadError(415, 'A language version of a document must be a PDF file');
  }
  return { file_key: fileKey, content_type: contentType, size, sha256 };
};

export class LocaleFileRefused extends Error {
  constructor(
    readonly reason: 'asset' | 'kind' | 'locale',
    message: string
  ) {
    super(message);
  }
}

export type SetLocaleFileRequest = {
  db: DatabaseAdapter;
  storage: FileStorage;
  maxBytes: number;
  workspaceId: string;
  userId: string;
  assetId: string;
  purpose: LocaleFilePurpose;
  locale: string;
  /** The file name sent with it, if any */
  name: string | null;
  body: ReadableStream<Uint8Array>;
};

/**
 * Sets the caption of a video or the language version of a document in a locale. The file it
 * replaces is removed once the new one is recorded, and nothing is left in storage on failure.
 */
export const setLocaleFile = async (request: SetLocaleFileRequest): Promise<LocaleFile> => {
  const { db, storage, workspaceId, assetId, purpose, locale } = request;
  const asset = await db.assets.getAsset(workspaceId, assetId);
  if (asset === null) throw new LocaleFileRefused('asset', 'Asset not found');
  if (asset.kind !== LOCALE_FILE_KINDS[purpose]) {
    throw new LocaleFileRefused(
      'kind',
      `A ${purpose} belongs to a ${LOCALE_FILE_KINDS[purpose]}, not a ${asset.kind}`
    );
  }
  if ((await db.locales.getLocale(workspaceId, locale)) === null) {
    throw new LocaleFileRefused('locale', `Locale '${locale}' not found`);
  }
  const stored = await store(storage, workspaceId, purpose, request.body, request.maxBytes);
  const file: AssetLocaleFileDb = {
    ...stored,
    workspace_id: workspaceId,
    id: randomUUID(),
    asset_id: assetId,
    purpose,
    locale,
    name: request.name ?? defaultLocaleFileName(asset.name, purpose, locale),
    created_by: request.userId,
    created_at: new Date()
  };
  let replaced: AssetLocaleFileDb | null;
  try {
    replaced = await db.core.transaction(tx => tx.assets.putLocaleFile(file));
  } catch (error) {
    await removeLocaleFiles(storage, workspaceId, [file]);
    throw error;
  }
  if (replaced !== null) {
    await removeReplacedLocaleFiles(db, storage, workspaceId, [replaced]);
  }
  return toLocaleFile(file);
};

import { randomUUID } from 'node:crypto';
import { allowsLink } from '@hyllahq/api-types/allowedAssetRoles';
import { dateOf, rightsStatus } from '@hyllahq/api-types/assetRights';
import { ASSET_CONTENT_TYPES, type Asset } from '@hyllahq/api-types/assetsContract';
import type { DatabaseAdapter } from '../../db/database';
import { findDam } from '../../plugins/extensions';
import { type FileStorage, streamOf } from '../../storage/fileStorage';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import { rolesOfEntity } from '../entities/typeAssetRoles';
import { findDuplicate } from './assetDuplicates';
import { createIngest } from './assetIngest';
import { toLocaleFile } from './assetLocaleFiles';
import { readImage, readMp4Duration } from './assetMetadata';
import { enqueueRenditions } from './assetRenditionStore';
import { deleteStoredFiles, letGoOfFiles } from './retiredFiles';
import { isViewable } from '../workspace/recordAccess';
import { enqueueThumbnail } from './assetThumbnailQueue';
import {
  type AssetAltDb,
  type AssetDb,
  type AssetLocaleFileDb,
  assetOf,
  type AssetRowDb
} from './db/assetsDatabase';

/** Where the files of assets are kept, by their file key. */
export const ASSET_SCOPE = 'assets';
export const THUMBNAIL_SCOPE = 'asset-thumbnails';

export const toAsset = (
  row: AssetRowDb,
  files: readonly AssetLocaleFileDb[],
  defaultAlt: readonly AssetAltDb[],
  today: string
): Asset => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  content_type: row.content_type,
  size: row.size,
  width: row.width,
  height: row.height,
  duration_ms: row.duration_ms,
  has_thumbnail: row.has_thumbnail,
  tags: row.tags,
  source: row.source,
  licence: row.licence,
  licence_holder: row.licence_holder,
  licence_note: row.licence_note,
  expires_at: row.expires_at,
  rights_status: rightsStatus(row, today),
  locale_files: files.filter(file => file.asset_id === row.id).map(toLocaleFile),
  default_alt:
    row.kind === 'image'
      ? Object.fromEntries(
          defaultAlt.filter(alt => alt.asset_id === row.id).map(alt => [alt.locale, alt.text])
        )
      : {},
  usage_count: row.usage_count,
  duplicate_of:
    row.duplicate_of === null || row.duplicate_kind === null
      ? null
      : {
          id: row.duplicate_of,
          name: row.duplicate_of_name ?? '',
          kind: row.duplicate_kind
        },
  created_by:
    row.created_by === null
      ? null
      : { id: row.created_by, display_name: row.created_by_name ?? '' },
  created_at: row.created_at.toISOString(),
  updated_at: row.updated_at.toISOString(),
  dam:
    row.dam === null
      ? null
      : {
          connector: row.dam.connector,
          label: findDam(row.dam.connector)?.item.label ?? row.dam.connector,
          external_id: row.dam.external_id,
          synced_at: row.dam.synced_at.toISOString(),
          missing: row.dam.missing,
          error: row.dam.error
        }
});

/**
 * The assets as the API shows them, with their captions and language versions, and their default
 * alt text in the locales the reader may see.
 */
export const toAssets = async (
  db: DatabaseAdapter,
  workspaceId: string,
  rows: readonly AssetRowDb[],
  altLocales: 'all' | string[]
): Promise<Asset[]> => {
  const ids = rows.map(row => row.id);
  const [files, defaultAlt] = await Promise.all([
    db.assets.listLocaleFiles(workspaceId, ids),
    db.assets.listDefaultAlt(workspaceId, ids)
  ]);
  const readable = defaultAlt.filter(alt => isViewable(altLocales, alt.locale));
  const today = dateOf(new Date());
  return rows.map(row => toAsset(row, files, readable, today));
};

/**
 * Stores the default alt text of an image in a locale; an empty text clears it. Returns whether it
 * changed, after which the records linking the image are to be rescored.
 */
export const writeDefaultAlt = async (
  tx: DatabaseAdapter,
  { workspaceId, actor }: { workspaceId: string; actor: string },
  assetId: string,
  locale: string,
  text: string | null
) => {
  const current = (await tx.assets.listDefaultAlt(workspaceId, [assetId])).find(
    alt => alt.locale === locale
  );
  const next = text?.trim() ?? '';
  if (next === (current?.text ?? '')) return false;
  if (next === '') return tx.assets.deleteDefaultAlt(workspaceId, assetId, locale);
  await tx.assets.setDefaultAlt({
    workspace_id: workspaceId,
    asset_id: assetId,
    locale,
    text: next,
    updated_by: actor,
    updated_at: new Date()
  });
  return true;
};

/** Sets the default alt text of an image in a locale and rescores the records that link it. */
export const setDefaultAlt = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string },
  assetId: string,
  locale: string,
  text: string | null
) => {
  if (!(await writeDefaultAlt(tx, context, assetId, locale, text))) return;
  const links = await tx.assetLinks.listLinksOfAsset(context.workspaceId, assetId);
  await refreshCompletenessBelow(
    tx,
    context.workspaceId,
    links.map(link => link.entity_id)
  );
};

/** Removes the files of an asset; a failure is logged, as the asset itself is gone already. */
export const removeFiles = async (
  storage: FileStorage,
  workspaceId: string,
  file: Pick<AssetDb, 'file_key'>
) =>
  // A background job may have published a thumbnail since the asset was read for deletion.
  deleteStoredFiles(
    storage,
    workspaceId,
    [ASSET_SCOPE, THUMBNAIL_SCOPE].map(scope => ({ scope, file_key: file.file_key }))
  );

/** As `removeFiles`, for the file of an asset that stays, which a release may still send. */
export const removeReplacedFile = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  workspaceId: string,
  { asset_id, file_key }: { asset_id: string; file_key: string }
) => {
  await deleteStoredFiles(storage, workspaceId, [{ scope: THUMBNAIL_SCOPE, file_key }]);
  await letGoOfFiles(db, storage, workspaceId, [{ asset_id, scope: ASSET_SCOPE, file_key }]);
};

export type StoredFile = Pick<
  AssetDb,
  | 'kind'
  | 'content_type'
  | 'size'
  | 'sha256'
  | 'file_key'
  | 'width'
  | 'height'
  | 'duration_ms'
  | 'has_thumbnail'
  | 'phash'
>;

/**
 * Streams an upload into storage under a new file key, refusing it when it is too large or not a
 * type an asset may have, then reads its dimensions or duration and makes a thumbnail of an image.
 * Nothing is left in storage when it fails.
 */
export const storeFile = async (
  storage: FileStorage,
  workspaceId: string,
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  fileKey: string = randomUUID()
): Promise<StoredFile> => {
  const ingest = createIngest(maxBytes);
  await storage.write(workspaceId, ASSET_SCOPE, fileKey, body.pipeThrough(ingest.transform));
  const { size, sha256, contentType } = ingest.result();
  const kind = ASSET_CONTENT_TYPES[contentType];
  const file: StoredFile = {
    kind,
    content_type: contentType,
    size,
    sha256,
    file_key: fileKey,
    width: null,
    height: null,
    duration_ms: null,
    has_thumbnail: false,
    phash: null
  };
  try {
    if (kind === 'image') {
      const image = await readImage(await storage.read(workspaceId, ASSET_SCOPE, fileKey));
      await storage.write(workspaceId, THUMBNAIL_SCOPE, fileKey, streamOf(image.thumbnail));
      return {
        ...file,
        width: image.width,
        height: image.height,
        has_thumbnail: true,
        phash: image.phash
      };
    }
    if (kind === 'video') {
      const duration = await readMp4Duration(await storage.read(workspaceId, ASSET_SCOPE, fileKey));
      return { ...file, duration_ms: duration };
    }
    return file;
  } catch (error) {
    await removeFiles(storage, workspaceId, { file_key: fileKey });
    throw error;
  }
};

/** Runs the database part of an upload, removing the stored files again if it fails. */
export const recording = async <T>(
  storage: FileStorage,
  workspaceId: string,
  file: StoredFile,
  record: () => Promise<T>
) => {
  try {
    return await record();
  } catch (error) {
    await removeFiles(storage, workspaceId, file);
    throw error;
  }
};

export type UploadRequest = {
  db: DatabaseAdapter;
  storage: FileStorage;
  maxBytes: number;
  workspaceId: string;
  userId: string;
  /** From the upload, or null when it gave none. */
  name: string | null;
  body: ReadableStream<Uint8Array>;
  /** The locales the default alt text of the asset is returned in */
  altLocales: 'all' | string[];
};

export type IngestOptions = {
  /** A reserved key for repeatable bootstrap fixtures. Ordinary uploads generate a new key. */
  fileKey?: string;
  /** Answer with the asset that already has the same file, instead of adding a copy. */
  reuseExact?: boolean;
};

export const readAsset = async (
  { db, workspaceId, altLocales }: Pick<UploadRequest, 'db' | 'workspaceId' | 'altLocales'>,
  id: string
) =>
  (await toAssets(db, workspaceId, [(await db.assets.getAsset(workspaceId, id))!], altLocales))[0]!;

/** Adds the asset of an uploaded file that is in storage, and queues its background jobs. */
export const addUploadedAsset = async (
  tx: DatabaseAdapter,
  request: Pick<UploadRequest, 'workspaceId' | 'userId' | 'name'>,
  file: StoredFile,
  duplicate: Awaited<ReturnType<typeof findDuplicate>>
) => {
  const { workspaceId, userId } = request;
  const id = randomUUID();
  const now = new Date();
  await tx.assets.createAsset({
    ...file,
    duplicate_of: duplicate?.id ?? null,
    duplicate_kind: duplicate?.kind ?? null,
    duplicate_dismissed: false,
    id,
    workspace_id: workspaceId,
    name: request.name ?? defaultName(file),
    tags: [],
    source: 'uploaded',
    licence: 'unknown',
    licence_holder: null,
    licence_note: null,
    expires_at: null,
    created_by: userId,
    updated_by: userId,
    created_at: now,
    updated_at: now
  });
  // The renditions channels take are made in the background
  if (file.kind === 'image') await enqueueRenditions(tx, workspaceId, id);
  await enqueueThumbnail(tx, workspaceId, id, file);
  return id;
};

/** A new asset from an upload, or with `reuseExact` the one that has the file already. */
export const ingestAsset = async (
  request: UploadRequest,
  options: IngestOptions = {}
): Promise<{ asset: Asset; reused: boolean }> => {
  const { db, storage, workspaceId, userId } = request;
  const file = await storeFile(
    storage,
    workspaceId,
    request.body,
    request.maxBytes,
    options.fileKey
  );
  // An upload is never refused for being a duplicate; it is flagged, and the uploader warned
  const duplicate = await findDuplicate(db, workspaceId, {
    ...file,
    excludeId: null
  });
  const { id, reused } = await recording(storage, workspaceId, file, () =>
    db.core.transaction(async tx => {
      if (options.reuseExact) {
        // Under the workspace write lock, so that the same file is not added twice at once
        await openChangeSet(tx, { workspaceId, actor: userId });
        const same = await tx.assets.findAssetBySha256(workspaceId, file.sha256, null);
        if (same !== null) return { id: same.id, reused: true };
      }
      return { id: await addUploadedAsset(tx, request, file, duplicate), reused: false };
    })
  );
  if (reused) await removeFiles(storage, workspaceId, file);
  return { asset: await readAsset(request, id), reused };
};

/** A new asset from an upload. */
export const uploadAsset = async (
  request: UploadRequest,
  options: Pick<IngestOptions, 'fileKey'> = {}
): Promise<Asset> => (await ingestAsset(request, options)).asset;

/** A new file of a kind that a role the asset is linked in does not take. */
export class AssetKindConflict extends Error {}

/** A change to what an asset linked from a DAM takes from there. */
export class LinkedAssetConflict extends Error {
  constructor() {
    super('The asset is linked from a DAM; change it there');
  }
}

/** Refuses a kind that a role of the asset, or the type of a record it is on, does not take; returns the records it is linked on. */
const requireLinkableKind = async (
  db: DatabaseAdapter,
  workspaceId: string,
  assetId: string,
  kind: AssetDb['kind']
) => {
  const links = await db.assetLinks.listLinksOfAsset(workspaceId, assetId);
  const linkedRoles = new Set(links.map(link => link.role_code));
  const refusing = (await db.assetLinks.listRoles(workspaceId)).filter(
    role => linkedRoles.has(role.code) && !role.kinds.includes(kind)
  );
  if (refusing.length > 0) {
    const names = refusing.map(role => `'${role.code}'`).join(', ');
    throw new AssetKindConflict(
      `The asset is linked in the role ${names}, which does not take a ${kind}`
    );
  }
  for (const link of links) {
    if (allowsLink(await rolesOfEntity(db, workspaceId, link.entity_id), link.role_code, kind)) {
      continue;
    }
    throw new AssetKindConflict(
      `The asset is linked in the role '${link.role_code}' on a record whose type does not take a ${kind} there`
    );
  }
  return [...new Set(links.map(link => link.entity_id))];
};

/**
 * Points an asset at a new file that is in storage, with whatever else changes with it. Run it in
 * a transaction under the workspace write lock, so that no link or role changes meanwhile, and
 * remove the old file once it commits.
 */
export const swapAssetFile = async (
  tx: DatabaseAdapter,
  userId: string | null,
  current: AssetRowDb,
  file: StoredFile,
  changes: Partial<AssetDb>
) => {
  const asset = assetOf(current);
  const { workspace_id: workspaceId, id } = asset;
  const relinked =
    file.kind === current.kind ? [] : await requireLinkableKind(tx, workspaceId, id, file.kind);
  const duplicate = await findDuplicate(tx, workspaceId, { ...file, excludeId: id });
  await tx.assets.updateAsset({
    ...asset,
    ...changes,
    ...file,
    // The new file is judged afresh
    duplicate_of: duplicate?.id ?? null,
    duplicate_kind: duplicate?.kind ?? null,
    duplicate_dismissed: false,
    updated_by: userId,
    updated_at: new Date()
  });
  if (file.kind === 'image') {
    // Whatever was found of the old file does not hold for the new one
    await tx.assetDelivery.setWhiteBackground(workspaceId, id, null);
    for (const proposal of await tx.ai.listTagProposals(workspaceId, {
      asset_id: id,
      status: 'proposed',
      limit: 100
    })) {
      await tx.ai.closeTagProposal(workspaceId, proposal.id, 'replaced', userId, new Date());
    }
    for (const proposal of await tx.ai.listOpenDefaultAltProposals(workspaceId, id)) {
      await tx.ai.closeDefaultAltProposal(workspaceId, proposal.id, 'replaced', userId, new Date());
    }
    await enqueueRenditions(tx, workspaceId, id);
  }
  await enqueueThumbnail(tx, workspaceId, id, file);
  // Alt text and the asset rules of channels depend on the kind
  await refreshCompletenessBelow(tx, workspaceId, relinked);
};

/**
 * Replaces the file of an asset, keeping its id and tags, and its name unless the upload gives
 * one. The old file is removed once the asset points at the new one, so it is never missing.
 */
export const replaceAssetFile = async (
  request: UploadRequest & { id: string }
): Promise<Asset | null> => {
  const { db, storage, workspaceId, userId, id } = request;
  const existing = await db.assets.getAsset(workspaceId, id);
  if (existing === null) return null;
  if (existing.dam !== null) throw new LinkedAssetConflict();
  const file = await storeFile(storage, workspaceId, request.body, request.maxBytes);
  const previous = await recording(storage, workspaceId, file, () =>
    db.core.transaction(async tx => {
      // Take the workspace write lock, so that no link or role changes while they are checked
      await openChangeSet(tx, { workspaceId, actor: userId });
      // Read again, so that the file replaced is the one the asset has now
      const current = await tx.assets.getAsset(workspaceId, id);
      if (current === null) return null;
      await swapAssetFile(tx, userId, current, file, { name: request.name ?? current.name });
      return current;
    })
  );
  if (previous === null) {
    await removeFiles(storage, workspaceId, file);
    return null;
  }
  await removeReplacedFile(db, storage, workspaceId, {
    asset_id: id,
    file_key: previous.file_key
  });
  return readAsset(request, id);
};

/** The extension of a file by its type. */
export const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/tiff': 'tiff',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf'
};

const defaultName = (file: StoredFile) => `upload.${EXTENSIONS[file.content_type] ?? 'bin'}`;

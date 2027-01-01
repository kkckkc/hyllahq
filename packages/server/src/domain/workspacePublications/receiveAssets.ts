import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { findDuplicate } from '../assets/assetDuplicates';
import {
  defaultLocaleFileName,
  LOCALE_FILE_SCOPE,
  removeLocaleFiles
} from '../assets/assetLocaleFiles';
import { enqueueRenditions } from '../assets/assetRenditionStore';
import { enqueueThumbnail } from '../assets/assetThumbnailQueue';
import {
  ASSET_SCOPE,
  AssetKindConflict,
  removeFiles,
  type StoredFile,
  swapAssetFile,
  THUMBNAIL_SCOPE,
  writeDefaultAlt
} from '../assets/assetService';
import { type AssetDb, assetOf } from '../assets/db/assetsDatabase';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type {
  PublicationAssetDb,
  PublishedAsset,
  PublishedLocaleFile,
  ReceivedAssetState
} from './db/workspacePublicationsDatabase';

export type AssetRun = {
  workspace: string;
  sourceWorkspace: string;
  userId: string;
  locales: ReadonlySet<string>;
};

/** The files of an asset that have been copied here ahead of the transaction that records them. */
export type StagedAsset = {
  item: PublicationAssetDb;
  /** The new file key of the file, when it was copied */
  fileKey: string | null;
  /** The new file keys of the captions and language versions that were copied, by `purpose|locale` */
  localeKeys: Map<string, string>;
  errors: JobRecordErrorInput[];
};

/** Details that are updated one by one, each unless it was changed here. */
const DETAILS = [
  'name',
  'tags',
  'licence',
  'licence_holder',
  'licence_note',
  'expires_at'
] as const;

const addressOf = (file: Pick<PublishedLocaleFile, 'purpose' | 'locale'>) =>
  `${file.purpose}|${file.locale}`;

const errorOf = (sourceId: string, code: string, message: string): JobRecordErrorInput => ({
  record_ref: `upstream asset ${sourceId}`,
  record_key: sourceId,
  entity_id: null,
  field: null,
  code,
  message
});

/** Removes what was copied and, after all, is not used. */
export const discardStaged = async (
  storage: FileStorage,
  workspace: string,
  staged: readonly StagedAsset[],
  used: ReadonlySet<string> = new Set()
) => {
  for (const { fileKey, localeKeys } of staged) {
    if (fileKey !== null && !used.has(fileKey)) {
      await removeFiles(storage, workspace, { file_key: fileKey });
    }
    await removeLocaleFiles(
      storage,
      workspace,
      [...localeKeys.values()].filter(key => !used.has(key)).map(file_key => ({ file_key }))
    );
  }
};

/**
 * Copies the files of an asset that are new or changed upstream and may replace what is here.
 * Done outside the transaction, so that large files do not hold the write lock.
 */
export const stageAsset = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  run: AssetRun,
  item: PublicationAssetDb
): Promise<StagedAsset> => {
  const { workspace, sourceWorkspace } = run;
  const { data, source_id: sourceId } = item;
  const staged: StagedAsset = { item, fileKey: null, localeKeys: new Map(), errors: [] };
  const received = await db.workspacePublications.getReceivedAsset(
    workspace,
    sourceWorkspace,
    sourceId
  );
  const asset = received === null ? null : await db.assets.getAsset(workspace, received.asset_id);
  // Deleted or merged here
  if (received !== null && (received.detached || asset === null)) return staged;

  /** Copies from the publishing workspace, unless the file has been replaced or deleted there. */
  const copy = async (scopes: readonly string[], key: string) => {
    for (const scope of scopes) {
      if (!(await storage.exists(sourceWorkspace, scope, key))) return null;
    }
    const newKey = randomUUID();
    for (const scope of scopes) {
      await storage.write(
        workspace,
        scope,
        newKey,
        await storage.read(sourceWorkspace, scope, key)
      );
    }
    return newKey;
  };
  const unavailable = (what: string) =>
    staged.errors.push(
      errorOf(
        sourceId,
        'file_unavailable',
        `The ${what} of '${data.name}' has changed upstream since it was published. Publish again`
      )
    );

  try {
    const fileChanged =
      received === null ||
      (data.sha256 !== received.state.sha256 &&
        asset!.sha256 === received.state.sha256 &&
        asset!.sha256 !== data.sha256);
    if (fileChanged) {
      // The original of a linked asset is in the DAM, not in the storage of either workspace
      const original = data.dam ? [] : [ASSET_SCOPE];
      staged.fileKey = await copy(
        data.has_thumbnail ? [...original, THUMBNAIL_SCOPE] : original,
        data.file_key
      );
      if (staged.fileKey === null) unavailable('file');
    }
    // A new asset without its file is not made, so nothing else of it is needed
    if (received === null && staged.fileKey === null) return staged;

    const local = asset === null ? [] : await db.assets.listLocaleFiles(workspace, [asset.id]);
    for (const file of data.locale_files) {
      if (!run.locales.has(file.locale)) continue;
      const address = addressOf(file);
      const last = received?.state.locale_files[address];
      const here = local.find(one => addressOf(one) === address)?.sha256;
      if (file.sha256 === last || file.sha256 === here || here !== last) continue;
      const key = await copy([LOCALE_FILE_SCOPE], file.file_key);
      if (key === null) unavailable(`${file.purpose} (${file.locale})`);
      else staged.localeKeys.set(address, key);
    }
    return staged;
  } catch (error) {
    await discardStaged(storage, workspace, [staged]);
    throw error;
  }
};

const storedFile = (data: PublishedAsset, fileKey: string): StoredFile => ({
  kind: data.kind,
  content_type: data.content_type,
  size: data.size,
  sha256: data.sha256,
  file_key: fileKey,
  width: data.width,
  height: data.height,
  duration_ms: data.duration_ms,
  has_thumbnail: data.has_thumbnail,
  phash: data.phash
});

const detailsOf = (data: PublishedAsset) => ({
  name: data.name,
  tags: data.tags,
  licence: data.licence,
  licence_holder: data.licence_holder,
  licence_note: data.licence_note,
  expires_at: data.expires_at
});

export type AssetResult = {
  errors: JobRecordErrorInput[];
  changed: boolean;
  /** The staged files that are now in use */
  used: string[];
  /** Files to remove once the transaction commits */
  replaced: { asset_id: string; file_key: string }[];
  replacedLocaleFiles: { asset_id: string; file_key: string }[];
};

/**
 * Makes or updates the asset here from what was staged. A file or detail is changed only if it is
 * still what was last received, so what was changed here stays, and an asset deleted here is not
 * made again.
 */
export const receiveAsset = async (
  tx: DatabaseAdapter,
  run: AssetRun,
  staged: StagedAsset
): Promise<AssetResult> => {
  const { workspace, sourceWorkspace, userId } = run;
  const { data, source_id: sourceId } = staged.item;
  const result: AssetResult = {
    errors: [...staged.errors],
    changed: false,
    used: [],
    replaced: [],
    replacedLocaleFiles: []
  };
  const received = await tx.workspacePublications.getReceivedAsset(
    workspace,
    sourceWorkspace,
    sourceId
  );
  const current = received === null ? null : await tx.assets.getAsset(workspace, received.asset_id);
  if (received !== null && (received.detached || current === null)) return result;

  const assetId = current?.id ?? randomUUID();
  const state: ReceivedAssetState = {
    ...detailsOf(data),
    sha256: received?.state.sha256 ?? data.sha256,
    locale_files: { ...received?.state.locale_files }
  };

  if (received === null) {
    if (staged.fileKey === null) return result;
    const now = new Date();
    const file = storedFile(data, staged.fileKey);
    const duplicate = await findDuplicate(tx, workspace, { ...file, excludeId: null });
    await tx.assets.createAsset({
      ...file,
      ...detailsOf(data),
      source: data.source,
      duplicate_of: duplicate?.id ?? null,
      duplicate_kind: duplicate?.kind ?? null,
      duplicate_dismissed: false,
      id: assetId,
      workspace_id: workspace,
      created_by: userId,
      updated_by: userId,
      created_at: now,
      updated_at: now
    });
    if (data.kind === 'image') await enqueueRenditions(tx, workspace, assetId);
    await enqueueThumbnail(tx, workspace, assetId, file);
    result.used.push(staged.fileKey);
    result.changed = true;
  } else {
    const asset = current!;
    const changes: Partial<AssetDb> = Object.fromEntries(
      DETAILS.filter(
        field =>
          isDeepStrictEqual(asset[field], received.state[field]) &&
          !isDeepStrictEqual(asset[field], data[field])
      ).map(field => [field, data[field]])
    );
    const replaceable =
      data.sha256 !== received.state.sha256 &&
      asset.sha256 === received.state.sha256 &&
      asset.sha256 !== data.sha256;
    let swapped = false;
    if (replaceable && staged.fileKey !== null) {
      const file = storedFile(data, staged.fileKey);
      try {
        await tx.core.savepoint(savepoint =>
          swapAssetFile(savepoint, userId, asset, file, changes)
        );
        swapped = true;
        result.used.push(staged.fileKey);
        result.replaced.push({ asset_id: asset.id, file_key: asset.file_key });
      } catch (error) {
        if (!(error instanceof AssetKindConflict)) throw error;
        result.errors.push(errorOf(sourceId, 'kind_conflict', error.message));
      }
    }
    // One that could not be replaced is tried again with the next version
    if (!replaceable || swapped) state.sha256 = data.sha256;
    if (!swapped && Object.keys(changes).length > 0) {
      await tx.assets.updateAsset({
        ...assetOf(asset),
        ...changes,
        updated_by: userId,
        updated_at: new Date()
      });
    }
    result.changed = swapped || Object.keys(changes).length > 0;
  }

  if (data.dam) {
    const link = current?.dam ?? null;
    // The revision is of the file that is here, which may not be the one published
    const revision = state.sha256 === data.sha256 ? data.dam.revision : link?.revision;
    if (revision !== undefined) {
      if (link !== null && link.missing !== data.dam.missing) result.changed = true;
      await tx.assets.putDamLink({
        workspace_id: workspace,
        asset_id: assetId,
        connector: data.dam.connector,
        external_id: data.dam.external_id,
        revision,
        dam_tags: data.tags,
        synced_at: new Date(),
        missing: data.dam.missing,
        received: true,
        error: null
      });
    }
  }

  const local = await tx.assets.listLocaleFiles(workspace, [assetId]);
  for (const file of data.locale_files) {
    if (!run.locales.has(file.locale)) continue;
    const address = addressOf(file);
    const last = state.locale_files[address];
    const here = local.find(one => addressOf(one) === address)?.sha256;
    const key = staged.localeKeys.get(address);
    if (file.sha256 !== here && here === last && file.sha256 !== last) {
      // Unless the copy failed, which the next version tries again
      if (key === undefined) continue;
      const { file_key: _, ...published } = file;
      const previous = await tx.assets.putLocaleFile({
        ...published,
        name: file.name ?? defaultLocaleFileName(data.name, file.purpose, file.locale),
        workspace_id: workspace,
        id: randomUUID(),
        asset_id: assetId,
        file_key: key,
        created_by: userId,
        created_at: new Date()
      });
      if (previous !== null) result.replacedLocaleFiles.push(previous);
      result.used.push(key);
      result.changed = true;
    }
    state.locale_files[address] = file.sha256;
  }
  // What was removed upstream is removed here too, if it is still what was received
  const published = new Set(data.locale_files.map(addressOf));
  for (const [address, sha256] of Object.entries(state.locale_files)) {
    if (published.has(address)) continue;
    const here = local.find(one => addressOf(one) === address);
    if (here?.sha256 === sha256) {
      const removed = await tx.assets.deleteLocaleFile(
        workspace,
        assetId,
        here.purpose,
        here.locale
      );
      if (removed !== null) result.replacedLocaleFiles.push(removed);
      result.changed = true;
    }
    delete state.locale_files[address];
  }

  // The default alt text, in each locale unless it was changed here
  const lastAlt = received?.state.alt ?? {};
  const alt = Object.fromEntries(
    Object.entries(data.alt ?? {}).filter(([locale]) => run.locales.has(locale))
  );
  const altHere = new Map(
    (await tx.assets.listDefaultAlt(workspace, [assetId])).map(one => [one.locale, one.text])
  );
  for (const locale of new Set([...Object.keys(lastAlt), ...Object.keys(alt)])) {
    const text = altHere.get(locale);
    if (text !== lastAlt[locale] || text === alt[locale]) continue;
    await writeDefaultAlt(
      tx,
      { workspaceId: workspace, actor: userId },
      assetId,
      locale,
      alt[locale] ?? null
    );
    result.changed = true;
  }
  if (Object.keys(alt).length > 0) state.alt = alt;

  await tx.workspacePublications.putReceivedAsset({
    workspace_id: workspace,
    source_workspace_id: sourceWorkspace,
    source_id: sourceId,
    asset_id: assetId,
    state,
    detached: false
  });
  if (result.changed && current !== null) {
    const links = await tx.assetLinks.listLinksOfAsset(workspace, assetId);
    await refreshCompletenessBelow(tx, workspace, [...new Set(links.map(link => link.entity_id))]);
  }
  return result;
};

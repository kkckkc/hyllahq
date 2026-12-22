import { randomUUID } from 'node:crypto';
import { assetExpirySchema, assetTagSchema } from '@hyllahq/api-types/assetsContract';
import { ASSET_LICENCES, ASSET_MAX_TAGS } from '@hyllahq/api-types/assetsContract';
import type { DamAssetItem } from '@hyllahq/api-types/damContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { findDam } from '../../plugins/extensions';
import {
  isExternalConnector,
  loadExternalDam,
  type ExternalConnectorEnv
} from '../externalConnectors/externalConnector';
import type { DamContext, PluginDam } from '../../plugins/dams';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { openChangeSet } from '../history/historyService';
import { findDuplicate } from './assetDuplicates';
import { cleanFileName } from './assetFileNames';
import { tooLarge } from './assetIngest';
import { enqueueRenditions } from './assetRenditionStore';
import { enqueueThumbnail } from './assetThumbnailQueue';
import { ASSET_SCOPE, removeFiles, type StoredFile, storeFile } from './assetService';

/** How long a call to a DAM that returns no file may take. */
const CALL_TIMEOUT_MS = 30_000;
const READ_TIMEOUT_MS = 10 * 60_000;

export class DamNotFound extends Error {}

/** The DAM failed, or answered with something that is not what the contract says. */
export class DamUnavailable extends Error {}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform(text => text || null);

const damAssetSchema = z.object({
  id: z.string().min(1).max(500),
  name: z.string().transform((name, context) => {
    const cleaned = cleanFileName(name);
    if (cleaned !== null) return cleaned;
    context.addIssue({ code: 'custom', message: 'An asset needs a name' });
    return z.NEVER;
  }),
  content_type: z.string(),
  size: z.number().int().nonnegative(),
  revision: z.string().min(1),
  // A tag that an asset cannot have is left out rather than refusing the asset
  tags: z
    .array(z.string())
    .default([])
    .transform(tags =>
      [
        ...new Set(
          tags.flatMap(tag => {
            const parsed = assetTagSchema.safeParse(tag);
            return parsed.success ? [parsed.data] : [];
          })
        )
      ]
        .slice(0, ASSET_MAX_TAGS)
        .sort()
    ),
  licence: z.enum(ASSET_LICENCES).default('unknown'),
  licence_holder: optionalText(200),
  licence_note: optionalText(2000),
  expires_at: assetExpirySchema.nullish().transform(date => date ?? null)
});

export type ReadDamAsset = z.output<typeof damAssetSchema>;

/** The parts of a DAM asset that the asset here follows. */
export const detailsFromDam = (info: ReadDamAsset) => ({
  name: info.name,
  licence: info.licence,
  licence_holder: info.licence_holder,
  licence_note: info.licence_note,
  expires_at: info.expires_at
});

export type ConnectedDam = {
  code: string;
  dam: PluginDam;
  context: (timeoutMs?: number) => DamContext;
};

/** What it takes to reach a DAM: the plugins' own, and those of the workspace's installed bundles. */
export type DamAccess = {
  /** Needed, with `external`, to find the DAMs of bundles */
  db?: DatabaseAdapter | undefined;
  /** Runs the DAMs of bundles; without it only those of plugins are found */
  external?: ExternalConnectorEnv | undefined;
  /** The most a file read from a DAM may hold */
  maxFileBytes: number;
};

export const connectedDam = async (
  access: DamAccess,
  code: string,
  workspaceId: string
): Promise<ConnectedDam> => {
  const found = findDam(code);
  if (found !== undefined) {
    return {
      code,
      dam: found.item,
      context: (timeoutMs = CALL_TIMEOUT_MS) => ({
        config: found.config,
        workspaceId,
        signal: AbortSignal.timeout(timeoutMs)
      })
    };
  }
  if (access.external === undefined || access.db === undefined || !isExternalConnector(code)) {
    throw new DamNotFound(`The DAM '${code}' is not installed`);
  }
  let loaded: Awaited<ReturnType<typeof loadExternalDam>>;
  try {
    loaded = await loadExternalDam(
      access.db,
      access.external,
      workspaceId,
      code,
      access.maxFileBytes
    );
  } catch (error) {
    throw new DamNotFound(error instanceof Error ? error.message : String(error));
  }
  return {
    code,
    dam: loaded.dam,
    context: (timeoutMs = CALL_TIMEOUT_MS) => ({
      config: loaded.config,
      workspaceId,
      signal: AbortSignal.timeout(timeoutMs)
    })
  };
};

/** Runs a call to a DAM, so that its failure is told apart from one of ours. */
export const callDam = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (error) {
    // Known to be gone, so there is nothing to call
    if (error instanceof FileNotFoundError) throw error;
    throw new DamUnavailable(
      `The DAM could not be read: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/** The asset as the DAM has it now; null when it no longer does. */
export const getDamAsset = async ({ dam, context }: ConnectedDam, externalId: string) => {
  const found = await callDam(() => dam.get(externalId, context()));
  return found === null ? null : callDam(async () => damAssetSchema.parse(found));
};

export const searchDam = async (
  db: DatabaseAdapter,
  connected: ConnectedDam,
  workspaceId: string,
  query: { text?: string; cursor?: string }
): Promise<{ items: DamAssetItem[]; next_cursor: string | null }> => {
  const { code, dam, context } = connected;
  const page = await callDam(() => dam.search(query, context()));
  const assets = await callDam(async () => z.array(damAssetSchema).parse(page.assets));
  const items = await Promise.all(
    assets.map(async asset => ({
      external_id: asset.id,
      name: asset.name,
      content_type: asset.content_type,
      size: asset.size,
      asset_id: (await db.assets.findDamLink(workspaceId, code, asset.id))?.asset_id ?? null
    }))
  );
  return { items, next_cursor: page.next_cursor ?? null };
};

/**
 * Reads the file of a DAM asset to make what is derived from it: its hash, dimensions and
 * thumbnail. The original itself is not kept.
 */
export const fetchDamFile = async (
  storage: FileStorage,
  workspaceId: string,
  { dam, context }: ConnectedDam,
  info: ReadDamAsset,
  maxBytes: number
): Promise<StoredFile> => {
  if (info.size > maxBytes) throw tooLarge(maxBytes);
  const body = await callDam(() => dam.read(info.id, context(READ_TIMEOUT_MS)));
  const file = await storeFile(storage, workspaceId, body, maxBytes);
  await storage.delete(workspaceId, ASSET_SCOPE, file.file_key);
  return file;
};

export type LinkRequest = {
  access: DamAccess;
  db: DatabaseAdapter;
  storage: FileStorage;
  maxBytes: number;
  workspaceId: string;
  userId: string;
  connector: string;
  externalId: string;
};

/**
 * Makes an asset that refers to one in a DAM. The one linked to it already, or else one with the
 * same file, is answered with instead, so that nothing is added twice.
 */
export const linkDamAsset = async (
  request: LinkRequest
): Promise<{ id: string; reused: boolean }> => {
  const { db, storage, maxBytes, workspaceId, userId, connector, externalId } = request;
  const connected = await connectedDam(request.access, connector, workspaceId);
  const linked = await db.assets.findDamLink(workspaceId, connector, externalId);
  if (linked !== null) return { id: linked.asset_id, reused: true };
  const info = await getDamAsset(connected, externalId);
  if (info === null) throw new DamNotFound('The asset is not in the DAM');
  const file = await fetchDamFile(storage, workspaceId, connected, info, maxBytes);
  const id = randomUUID();
  let existing: string | null;
  try {
    const duplicate = await findDuplicate(db, workspaceId, { ...file, excludeId: null });
    existing = await db.core.transaction(async tx => {
      // Under the workspace write lock, so that the same asset is not added twice at once
      await openChangeSet(tx, { workspaceId, actor: userId });
      const same =
        (await tx.assets.findDamLink(workspaceId, connector, externalId))?.asset_id ??
        (await tx.assets.findAssetBySha256(workspaceId, file.sha256, null))?.id;
      if (same !== undefined) return same;
      const now = new Date();
      await tx.assets.createAsset({
        ...file,
        ...detailsFromDam(info),
        tags: info.tags,
        source: 'external_dam',
        duplicate_of: duplicate?.id ?? null,
        duplicate_kind: duplicate?.kind ?? null,
        duplicate_dismissed: false,
        id,
        workspace_id: workspaceId,
        created_by: userId,
        updated_by: userId,
        created_at: now,
        updated_at: now
      });
      await tx.assets.putDamLink({
        workspace_id: workspaceId,
        asset_id: id,
        connector,
        external_id: externalId,
        revision: info.revision,
        dam_tags: info.tags,
        synced_at: now,
        missing: false,
        received: false,
        error: null
      });
      if (file.kind === 'image') await enqueueRenditions(tx, workspaceId, id);
      await enqueueThumbnail(tx, workspaceId, id, file);
      return null;
    });
  } catch (error) {
    await removeFiles(storage, workspaceId, file);
    throw error;
  }
  if (existing === null) return { id, reused: false };
  await removeFiles(storage, workspaceId, file);
  return { id: existing, reused: true };
};

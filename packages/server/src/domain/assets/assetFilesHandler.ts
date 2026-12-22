import type { AccessMeta } from '@hyllahq/api-types/accessMeta';
import {
  assetFilesContract,
  LOCALE_FILE_PURPOSES,
  type LocaleFilePurpose
} from '@hyllahq/api-types/assetsContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import { defineHandler, type H3Event } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { requireDirectWrite } from '../changePolicy/changePolicyService';
import { requireWritableEntity } from '../merges/mergedRecords';
import { requireRecordRight } from '../workspace/recordAccess';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { checkCaller } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { contentDisposition, fileNameFromDisposition } from './assetFileNames';
import { AssetUploadError, tooLarge } from './assetIngest';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { openAssetFile } from './assetOriginal';
import {
  CONTENT_TYPES,
  LOCALE_FILE_SCOPE,
  LocaleFileRefused,
  removeLocaleFiles,
  setLocaleFile
} from './assetLocaleFiles';
import {
  ASSET_SCOPE,
  AssetKindConflict,
  ingestAsset,
  LinkedAssetConflict,
  replaceAssetFile,
  THUMBNAIL_SCOPE,
  uploadAsset
} from './assetService';
import { LinkConflict } from './assetLinkService';
import { replaceAssetOnRecord } from './replaceOnRecord';
import { callDam, connectedDam, DamNotFound, DamUnavailable } from './damService';

const logger = createLogger('assets');

type Procedure =
  | keyof (typeof assetFilesContract)['assetFiles']
  | 'localeFileUpload'
  | 'localeFileDownload'
  | 'localeFileDelete';

const LOCALE_FILE_PATH =
  /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/locale-files\/([^/]+)\/([^/]+)\/?$/;

const ROUTES: { method: string; pattern: RegExp; procedure: Procedure }[] = [
  { method: 'PUT', pattern: LOCALE_FILE_PATH, procedure: 'localeFileUpload' },
  { method: 'GET', pattern: LOCALE_FILE_PATH, procedure: 'localeFileDownload' },
  {
    method: 'DELETE',
    pattern: LOCALE_FILE_PATH,
    procedure: 'localeFileDelete'
  },
  {
    method: 'POST',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/?$/,
    procedure: 'upload'
  },
  {
    method: 'PUT',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/file\/?$/,
    procedure: 'replace'
  },
  {
    method: 'PUT',
    pattern: /^\/api\/workspaces\/([^/]+)\/entities\/([^/]+)\/assets\/([^/]+)\/file\/?$/,
    procedure: 'replaceOnRecord'
  },
  {
    method: 'GET',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/file\/?$/,
    procedure: 'download'
  },
  {
    method: 'GET',
    pattern: /^\/api\/workspaces\/([^/]+)\/dams\/([^/]+)\/preview\/?$/,
    procedure: 'damPreview'
  },
  {
    method: 'GET',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/thumbnail\/?$/,
    procedure: 'thumbnail'
  }
];

const ruleOf = (procedure: Procedure) => {
  const { assetFiles, localeFiles } = assetFilesContract;
  const contract =
    procedure === 'localeFileUpload'
      ? localeFiles.upload
      : procedure === 'localeFileDownload'
        ? localeFiles.download
        : procedure === 'localeFileDelete'
          ? localeFiles.delete
          : assetFiles[procedure];
  return ((contract['~orpc'].meta ?? {}) as AccessMeta).access;
};

/** An error as oRPC would have answered it, so that clients see one shape. */
const errorResponse = (error: ORPCError<string, unknown>) =>
  Response.json(error.toJSON(), { status: error.status });

const asOrpcError = (error: unknown) => {
  if (error instanceof ORPCError) return error;
  if (error instanceof DamNotFound) {
    return new ORPCError('NOT_FOUND', { message: error.message });
  }
  if (error instanceof DamUnavailable) {
    return new ORPCError('BAD_GATEWAY', { message: error.message });
  }
  if (
    error instanceof AssetKindConflict ||
    error instanceof LinkedAssetConflict ||
    error instanceof LinkConflict
  ) {
    return new ORPCError('CONFLICT', { message: error.message });
  }
  if (error instanceof AssetUploadError) {
    const code =
      error.status === 413
        ? 'PAYLOAD_TOO_LARGE'
        : error.status === 415
          ? 'UNSUPPORTED_MEDIA_TYPE'
          : 'BAD_REQUEST';
    return new ORPCError(code, {
      status: error.status,
      message: error.message
    });
  }
  return null;
};

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Asset not found' });

// Downloads are files, not pages: never run them as such in the app's origin
const FILE_HEADERS = {
  'content-security-policy': "default-src 'none'; sandbox"
};

export type AssetFilesDependencies = {
  db: DatabaseAdapter;
  storage: FileStorage;
  maxFileBytes: number;
  /** Runs the DAMs of bundles; without it only those of plugins are reached */
  external?: ExternalConnectorEnv | undefined;
};

/**
 * Serves the routes of `assetFilesContract`, whose bodies are files streamed to and from
 * storage. oRPC would read a whole upload into memory before its handler ran, so these routes
 * are answered here, with the access rules their contract gives. Other requests pass on.
 */
export const createAssetFilesHandler = (deps: AssetFilesDependencies) => {
  const { db, storage, maxFileBytes } = deps;
  const damAccess = { db, external: deps.external, maxFileBytes };

  const uploadRequest = (event: AuthenticatedEvent, workspaceId: string) => {
    const declared = Number(event.req.headers.get('content-length') ?? Number.NaN);
    if (declared > maxFileBytes) throw tooLarge(maxFileBytes);
    return {
      db,
      storage,
      maxBytes: maxFileBytes,
      workspaceId,
      userId: event.context.user.id,
      name: fileNameFromDisposition(event.req.headers.get('content-disposition')),
      body: event.req.body ?? new ReadableStream<Uint8Array>({ start: c => c.close() }),
      altLocales: localesAnywhere(event.context.access!, 'data.view')
    };
  };

  const replaceOnRecord = async (
    event: AuthenticatedEvent,
    workspaceId: string,
    entityId: string,
    linkId: string
  ) => {
    // The checks `enforceAccess` makes of a record that a procedure names
    const access = event.context.access!;
    requireDirectWrite(access);
    await requireRecordRight(db, access, workspaceId, entityId, 'data.edit');
    await requireWritableEntity(db, access, workspaceId, entityId);
    const replaced = await replaceAssetOnRecord({
      ...uploadRequest(event, workspaceId),
      entityId,
      linkId
    });
    if (replaced === null) throw new ORPCError('NOT_FOUND', { message: 'Asset link not found' });
    return Response.json(replaced);
  };

  const upload = async (event: AuthenticatedEvent, workspaceId: string, id?: string) => {
    const request = uploadRequest(event, workspaceId);
    if (id === undefined) {
      if (event.url.searchParams.get('reuse') !== 'exact') {
        return Response.json(await uploadAsset(request), { status: 200 });
      }
      const { asset, reused } = await ingestAsset(request, { reuseExact: true });
      return Response.json({ ...asset, reused });
    }
    const replaced = await replaceAssetFile({ ...request, id });
    if (replaced === null) throw notFound();
    return Response.json(replaced);
  };

  /** Sends the client to storage itself, when storage can serve downloads. */
  const redirectToStorage = async (
    scope: string,
    workspaceId: string,
    key: string,
    contentType: string,
    disposition: string
  ) => {
    if (storage.presignDownload === undefined) return null;
    const url = await storage.presignDownload(workspaceId, scope, key, {
      contentType,
      contentDisposition: disposition
    });
    return new Response(null, {
      status: 302,
      headers: { location: url, 'cache-control': 'private, no-store' }
    });
  };

  const download = async (workspaceId: string, id: string) => {
    const asset = await db.assets.getAsset(workspaceId, id);
    if (asset === null) throw notFound();
    // The original of a linked asset is in its DAM, so storage cannot serve it
    const linked = asset.dam !== null;
    if (!linked) {
      const redirect = await redirectToStorage(
        ASSET_SCOPE,
        workspaceId,
        asset.file_key,
        asset.content_type,
        contentDisposition('attachment', asset.name)
      );
      if (redirect !== null) return redirect;
    }
    const content = linked
      ? await callDam(() => openAssetFile(storage, workspaceId, asset, damAccess))
      : await openAssetFile(storage, workspaceId, asset, damAccess);
    return new Response(content, {
      headers: {
        ...FILE_HEADERS,
        'content-type': asset.content_type,
        // The DAM may have a newer file than the one known here, so its size is not promised
        ...(linked ? {} : { 'content-length': String(asset.size) }),
        'content-disposition': contentDisposition('attachment', asset.name),
        'cache-control': 'private, no-cache'
      }
    });
  };

  const damPreview = async (workspaceId: string, connector: string, externalId: string) => {
    const { dam, context } = await connectedDam(damAccess, connector, workspaceId);
    const preview = await callDam(async () => dam.preview?.(externalId, context()) ?? null);
    // Only images are passed on, as they are shown in the app's origin
    if (preview === null || !/^image\/(jpeg|png|webp|gif)$/.test(preview.content_type)) {
      throw new ORPCError('NOT_FOUND', { message: 'There is no preview' });
    }
    return new Response(preview.body, {
      headers: {
        ...FILE_HEADERS,
        'content-type': preview.content_type,
        'cache-control': 'private, max-age=300'
      }
    });
  };

  /** The purpose and locale of a locale file route; a grant limited to locales holds to them. */
  const localeTarget = (
    event: AuthenticatedEvent,
    purpose: string,
    locale: string,
    edit: boolean
  ) => {
    if (!(LOCALE_FILE_PURPOSES as readonly string[]).includes(purpose)) {
      throw new ORPCError('NOT_FOUND', {
        message: 'Unknown kind of locale file'
      });
    }
    if (edit) {
      const allowed = localesAnywhere(event.context.access!, 'data.edit');
      if (allowed !== 'all' && !allowed.includes(locale)) {
        throw new ORPCError('FORBIDDEN', {
          message: `You may not edit locale '${locale}'`
        });
      }
    }
    return purpose as LocaleFilePurpose;
  };

  const setLocale = async (
    event: AuthenticatedEvent,
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) => {
    const declared = Number(event.req.headers.get('content-length') ?? Number.NaN);
    if (declared > maxFileBytes) throw tooLarge(maxFileBytes);
    try {
      const file = await setLocaleFile({
        db,
        storage,
        maxBytes: maxFileBytes,
        workspaceId,
        userId: event.context.user.id,
        assetId,
        purpose,
        locale,
        body: event.req.body ?? new ReadableStream<Uint8Array>({ start: c => c.close() })
      });
      return Response.json(file);
    } catch (error) {
      if (error instanceof LocaleFileRefused) {
        throw new ORPCError(error.reason === 'kind' ? 'BAD_REQUEST' : 'NOT_FOUND', {
          message: error.message
        });
      }
      throw error;
    }
  };

  const downloadLocale = async (
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) => {
    const file = await db.assets.getLocaleFile(workspaceId, assetId, purpose, locale);
    const asset = file === null ? null : await db.assets.getAsset(workspaceId, assetId);
    if (file === null || asset === null) {
      throw new ORPCError('NOT_FOUND', { message: 'Locale file not found' });
    }
    const extension = purpose === 'caption' ? 'vtt' : 'pdf';
    const redirect = await redirectToStorage(
      LOCALE_FILE_SCOPE,
      workspaceId,
      file.file_key,
      CONTENT_TYPES[purpose],
      contentDisposition('attachment', `${asset.name}.${locale}.${extension}`)
    );
    if (redirect !== null) return redirect;
    const content = await storage.read(workspaceId, LOCALE_FILE_SCOPE, file.file_key);
    return new Response(content, {
      headers: {
        ...FILE_HEADERS,
        'content-type': CONTENT_TYPES[purpose],
        'content-length': String(file.size),
        'content-disposition': contentDisposition(
          'attachment',
          `${asset.name}.${locale}.${extension}`
        ),
        'cache-control': 'private, no-cache'
      }
    });
  };

  const deleteLocale = async (
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) => {
    const deleted = await db.core.transaction(tx =>
      tx.assets.deleteLocaleFile(workspaceId, assetId, purpose, locale)
    );
    if (deleted === null) throw new ORPCError('NOT_FOUND', { message: 'Locale file not found' });
    await removeLocaleFiles(storage, workspaceId, [deleted]);
    return Response.json({ deleted: true });
  };

  const thumbnail = async (event: H3Event, workspaceId: string, id: string) => {
    const asset = await db.assets.getAsset(workspaceId, id);
    if (asset === null || !asset.has_thumbnail) throw notFound();
    // A new upload has a new key, so the key tells whether a cached thumbnail is still good
    const etag = `"${asset.file_key}"`;
    const headers = {
      ...FILE_HEADERS,
      etag,
      'cache-control': 'private, max-age=86400'
    };
    if (event.req.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers });
    }
    const content = await storage.read(workspaceId, THUMBNAIL_SCOPE, asset.file_key);
    return new Response(content, {
      headers: {
        ...headers,
        'content-type': 'image/webp',
        'content-disposition': contentDisposition('inline', `${asset.name}.webp`)
      }
    });
  };

  return defineHandler(async event => {
    const { pathname } = event.url;
    const method = event.req.method;
    const route = ROUTES.find(r => r.method === method && r.pattern.test(pathname));
    if (route === undefined) return;
    const [, workspace = '', id, purposeText = '', localeText = ''] =
      route.pattern.exec(pathname) ?? [];
    const workspaceId = decodeURIComponent(workspace);
    const assetId = id === undefined ? undefined : decodeURIComponent(id);
    const authenticated = event as AuthenticatedEvent;

    try {
      checkCaller(authenticated, ruleOf(route.procedure), `assetFiles.${route.procedure}`);
      switch (route.procedure) {
        case 'upload':
          return await upload(authenticated, workspaceId);
        case 'replace':
          return await upload(authenticated, workspaceId, assetId);
        case 'replaceOnRecord':
          return await replaceOnRecord(
            authenticated,
            workspaceId,
            assetId as string,
            decodeURIComponent(purposeText)
          );
        case 'download':
          return await download(workspaceId, assetId as string);
        case 'thumbnail':
          return await thumbnail(event, workspaceId, assetId as string);
        case 'damPreview':
          return await damPreview(
            workspaceId,
            assetId as string,
            event.url.searchParams.get('id') ?? ''
          );
        case 'localeFileUpload':
        case 'localeFileDownload':
        case 'localeFileDelete': {
          const locale = decodeURIComponent(localeText);
          const purpose = localeTarget(
            authenticated,
            decodeURIComponent(purposeText),
            locale,
            route.procedure !== 'localeFileDownload'
          );
          if (route.procedure === 'localeFileUpload') {
            return await setLocale(authenticated, workspaceId, assetId as string, purpose, locale);
          }
          return route.procedure === 'localeFileDownload'
            ? await downloadLocale(workspaceId, assetId as string, purpose, locale)
            : await deleteLocale(workspaceId, assetId as string, purpose, locale);
        }
      }
    } catch (error) {
      const known = asOrpcError(error);
      if (known !== null) return errorResponse(known);
      if (error instanceof FileNotFoundError) {
        logger.error(`The file of an asset is missing from storage: ${error.path}`);
        return errorResponse(
          new ORPCError('NOT_FOUND', {
            message: 'The file of the asset is missing'
          })
        );
      }
      logger.error(`Asset file request failed: ${method} ${pathname}`, error);
      return errorResponse(new ORPCError('INTERNAL_SERVER_ERROR'));
    }
  });
};

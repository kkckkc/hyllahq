import type { AccessMeta } from '@hyllahq/api-types/accessMeta';
import { assetFilesContract } from '@hyllahq/api-types/assetsContract';
import { ORPCError } from '@orpc/server';
import { defineHandler, type H3Event } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { checkCaller } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { contentDisposition, fileNameFromDisposition } from './assetFileNames';
import { AssetUploadError, tooLarge } from './assetIngest';
import { ASSET_SCOPE, replaceAssetFile, THUMBNAIL_SCOPE, uploadAsset } from './assetService';

const logger = createLogger('assets');

type Procedure = keyof (typeof assetFilesContract)['assetFiles'];

const ROUTES: { method: string; pattern: RegExp; procedure: Procedure }[] = [
  { method: 'POST', pattern: /^\/api\/workspaces\/([^/]+)\/assets\/?$/, procedure: 'upload' },
  {
    method: 'PUT',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/file\/?$/,
    procedure: 'replace'
  },
  {
    method: 'GET',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/file\/?$/,
    procedure: 'download'
  },
  {
    method: 'GET',
    pattern: /^\/api\/workspaces\/([^/]+)\/assets\/([^/]+)\/thumbnail\/?$/,
    procedure: 'thumbnail'
  }
];

const ruleOf = (procedure: Procedure) =>
  ((assetFilesContract.assetFiles[procedure]['~orpc'].meta ?? {}) as AccessMeta).access;

/** An error as oRPC would have answered it, so that clients see one shape. */
const errorResponse = (error: ORPCError<string, unknown>) =>
  Response.json(error.toJSON(), { status: error.status });

const asOrpcError = (error: unknown) => {
  if (error instanceof ORPCError) return error;
  if (error instanceof AssetUploadError) {
    const code =
      error.status === 413
        ? 'PAYLOAD_TOO_LARGE'
        : error.status === 415
          ? 'UNSUPPORTED_MEDIA_TYPE'
          : 'BAD_REQUEST';
    return new ORPCError(code, { status: error.status, message: error.message });
  }
  return null;
};

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Asset not found' });

// Downloads are files, not pages: never run them as such in the app's origin
const FILE_HEADERS = { 'content-security-policy': "default-src 'none'; sandbox" };

export type AssetFilesDependencies = {
  db: DatabaseAdapter;
  storage: FileStorage;
  maxFileBytes: number;
};

/**
 * Serves the routes of `assetFilesContract`, whose bodies are files streamed to and from
 * storage. oRPC would read a whole upload into memory before its handler ran, so these routes
 * are answered here, with the access rules their contract gives. Other requests pass on.
 */
export const createAssetFilesHandler = (deps: AssetFilesDependencies) => {
  const { db, storage, maxFileBytes } = deps;

  const upload = async (event: AuthenticatedEvent, workspaceId: string, id?: string) => {
    const declared = Number(event.req.headers.get('content-length') ?? Number.NaN);
    if (declared > maxFileBytes) throw tooLarge(maxFileBytes);
    const request = {
      db,
      storage,
      maxBytes: maxFileBytes,
      workspaceId,
      userId: event.context.user.id,
      name: fileNameFromDisposition(event.req.headers.get('content-disposition')),
      body: event.req.body ?? new ReadableStream<Uint8Array>({ start: c => c.close() })
    };
    if (id === undefined) return Response.json(await uploadAsset(request), { status: 200 });
    const replaced = await replaceAssetFile({ ...request, id });
    if (replaced === null) throw notFound();
    return Response.json(replaced);
  };

  const download = async (workspaceId: string, id: string) => {
    const asset = await db.assets.getAsset(workspaceId, id);
    if (asset === null) throw notFound();
    const content = await storage.read(workspaceId, ASSET_SCOPE, asset.file_key);
    return new Response(content, {
      headers: {
        ...FILE_HEADERS,
        'content-type': asset.content_type,
        'content-length': String(asset.size),
        'content-disposition': contentDisposition('attachment', asset.name),
        'cache-control': 'private, no-cache'
      }
    });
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
    const [, workspace = '', id] = route.pattern.exec(pathname) ?? [];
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
        case 'download':
          return await download(workspaceId, assetId as string);
        case 'thumbnail':
          return await thumbnail(event, workspaceId, assetId as string);
      }
    } catch (error) {
      const known = asOrpcError(error);
      if (known !== null) return errorResponse(known);
      if (error instanceof FileNotFoundError) {
        logger.error(`The file of an asset is missing from storage: ${error.path}`);
        return errorResponse(
          new ORPCError('NOT_FOUND', { message: 'The file of the asset is missing' })
        );
      }
      logger.error(`Asset file request failed: ${method} ${pathname}`, error);
      return errorResponse(new ORPCError('INTERNAL_SERVER_ERROR'));
    }
  });
};

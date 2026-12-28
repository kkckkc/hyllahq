import { dateOf } from '@hyllahq/api-types/assetRights';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { RENDITION_SCOPE } from './assetRenditionStore';

const PATH = /^\/api\/public\/images\/([^/]+)\/([0-9a-f-]+)\.(?:webp|jpg|png)$/;

const notFound = () => new Response('Not found', { status: 404 });

/**
 * Serves image renditions to anyone who has their link, for channels that have public image links
 * turned on, such as those of a shopping feed. It is mounted before authentication. A link holds the
 * random key of the rendition's file, so it cannot be guessed, and changes when the image is
 * rendered again; the earlier link keeps serving the earlier image. It stops working when the channel turns the links off or the rights end.
 */
export const createPublicImagesHandler = (db: DatabaseAdapter, storage: FileStorage) =>
  defineHandler(async event => {
    const method = event.req.method;
    if (method !== 'GET' && method !== 'HEAD') return;
    const match = PATH.exec(event.url.pathname);
    if (match === null) return;
    const [, workspace = '', fileKey = ''] = match;
    let workspaceId: string;
    try {
      workspaceId = decodeURIComponent(workspace);
    } catch {
      return notFound();
    }

    const rendition = await db.assetDelivery.getRenditionByFile(workspaceId, fileKey);
    if (rendition === null) return notFound();
    const config = await db.assetDelivery.getChannelConfig(workspaceId, rendition.channel_code);
    if (!config.public_images) return notFound();
    const asset = await db.assets.getAsset(workspaceId, rendition.asset_id);
    if (asset === null || (asset.expires_at !== null && asset.expires_at < dateOf(new Date()))) {
      return notFound();
    }

    const headers = {
      'content-type': rendition.content_type,
      'content-length': String(rendition.size),
      // Short enough that turning the links off or ending the rights takes effect
      'cache-control': 'public, max-age=3600',
      'content-security-policy': "default-src 'none'; sandbox"
    };
    if (method === 'HEAD') return new Response(null, { headers });
    try {
      return new Response(await storage.read(workspaceId, RENDITION_SCOPE, fileKey), { headers });
    } catch (error) {
      if (error instanceof FileNotFoundError) return notFound();
      throw error;
    }
  });

import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const ASSET_KINDS = ['image', 'video', 'document'] as const;
export const ASSET_SORTS = ['recent', 'largest', 'used'] as const;

/** The types an asset can have, by what its content is rather than what the upload claims. */
export const ASSET_CONTENT_TYPES = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/tiff': 'image',
  'video/mp4': 'video',
  'application/pdf': 'document'
} as const satisfies Record<string, AssetKind>;

export const ASSET_MAX_TAGS = 50;

export const assetKindSchema = z.enum(ASSET_KINDS);
export type AssetKind = z.infer<typeof assetKindSchema>;
export type AssetSort = (typeof ASSET_SORTS)[number];

export const assetTagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(50)
  .refine(tag => !tag.includes(','), 'A tag cannot contain a comma');

export const assetSchema = z.object({
  id: z.string(),
  kind: assetKindSchema,
  name: z.string().describe('The file name'),
  content_type: z.string(),
  size: z.number().int().describe('In bytes'),
  width: z.number().int().nullable().describe('Of an image, in pixels'),
  height: z.number().int().nullable().describe('Of an image, in pixels'),
  duration_ms: z.number().int().nullable().describe('Of a video'),
  has_thumbnail: z.boolean().describe('Whether the thumbnail endpoint has an image'),
  tags: z.array(z.string()),
  usage_count: z.number().int().describe('How many links to records the asset has'),
  created_by: z
    .object({ id: z.string(), display_name: z.string() })
    .nullable()
    .describe('Who uploaded it'),
  created_at: z.string(),
  updated_at: z.string()
});

export type Asset = z.infer<typeof assetSchema>;

const splitList = (text: string) =>
  text
    .split(',')
    .map(part => part.trim())
    .filter(part => part !== '');

const workspaceParam = z.object({ workspace: z.string() });
const assetParams = workspaceParam.extend({ id: z.string() });

/** The library of images, videos and documents of a workspace. */
export const assetsContract = {
  assets: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/assets' })
      .input(
        workspaceParam.extend({
          kind: assetKindSchema.optional(),
          tags: z
            .string()
            .transform(splitList)
            .pipe(z.array(assetTagSchema))
            .optional()
            .describe('Comma separated; assets with every one of them'),
          q: z.string().optional().describe('Part of the file name'),
          sort: z.enum(ASSET_SORTS).default('recent'),
          limit: z.coerce.number().int().min(1).max(100).default(60),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(assetSchema), total: z.number().int() })),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/assets/{id}' })
      .input(assetParams)
      .output(assetSchema),
    update: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/assets/{id}',
        description: 'Renames an asset or sets its tags; the file is replaced with PUT …/file'
      })
      .input(
        assetParams.extend({
          name: z.string().trim().min(1).max(255).optional(),
          tags: z.array(assetTagSchema).max(ASSET_MAX_TAGS).optional()
        })
      )
      .output(assetSchema),
    delete: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/assets/{id}',
        description: 'Deletes an asset and removes its file from storage'
      })
      .input(assetParams)
      .output(z.object({ deleted: z.literal(true) })),
    tags: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/asset-tags',
        description: 'The tags in use, with how many assets have each'
      })
      .input(workspaceParam)
      .output(z.array(z.object({ tag: z.string(), count: z.number().int() })))
  }
};

const uploadHeaders = z.object({
  'content-type': z.string().optional().describe('Ignored: the type is read from the content'),
  'content-disposition': z
    .string()
    .optional()
    .describe('`attachment; filename="…"` names the asset')
});

/**
 * The files of assets. Bodies are streamed rather than parsed, so these routes are served by
 * a handler of their own (`assetFilesHandler` in the server); this contract documents them and
 * says who may call them.
 */
export const assetFilesContract = {
  assetFiles: {
    upload: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets',
        inputStructure: 'detailed',
        description:
          'Uploads a file as a new asset. The body is the file itself (not a form): JPG, PNG, ' +
          'WebP, TIFF, MP4 or PDF, up to the configured maximum size'
      })
      .input(z.object({ params: workspaceParam, headers: uploadHeaders, body: z.file() }))
      .output(assetSchema),
    replace: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/assets/{id}/file',
        inputStructure: 'detailed',
        description:
          'Replaces the file of an asset, keeping its id and tags. The body is the file itself'
      })
      .input(z.object({ params: assetParams, headers: uploadHeaders, body: z.file() }))
      .output(assetSchema),
    download: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/assets/{id}/file' })
      .input(assetParams)
      .output(z.file()),
    thumbnail: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/assets/{id}/thumbnail',
        description: 'A small WebP preview of an image asset; 404 when it has none'
      })
      .input(assetParams)
      .output(z.file())
  }
};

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

export const LOCALE_FILE_PURPOSES = ['caption', 'version'] as const;
export const localeFilePurposeSchema = z.enum(LOCALE_FILE_PURPOSES);
export type LocaleFilePurpose = z.infer<typeof localeFilePurposeSchema>;

/** The file kinds that can have a file in a locale, and what it is for. */
export const LOCALE_FILE_KINDS = {
  caption: 'video',
  version: 'document'
} as const;

export const localeFileSchema = z.object({
  purpose: localeFilePurposeSchema.describe(
    '`caption`: a WebVTT file of a video; `version`: a language version of a document'
  ),
  locale: z.string(),
  size: z.number().int().describe('In bytes'),
  created_at: z.string()
});

export type LocaleFile = z.infer<typeof localeFileSchema>;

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
  locale_files: z
    .array(localeFileSchema)
    .describe('The captions of a video and the language versions of a document'),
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
          missing_alt_locale: z
            .string()
            .optional()
            .describe('Images with a link that has no alt text in this locale'),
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

const localeFileParams = assetParams.extend({
  purpose: localeFilePurposeSchema,
  locale: z.string()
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
      .input(
        z.object({
          params: workspaceParam,
          headers: uploadHeaders,
          body: z.file()
        })
      )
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
      .input(
        z.object({
          params: assetParams,
          headers: uploadHeaders,
          body: z.file()
        })
      )
      .output(assetSchema),
    download: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/assets/{id}/file'
      })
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
  },
  localeFiles: {
    upload: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/assets/{id}/locale-files/{purpose}/{locale}',
        inputStructure: 'detailed',
        description:
          'Sets the file of an asset in a locale, replacing the one there. A `caption` is a ' +
          'WebVTT file (starting with `WEBVTT`) of a video; a `version` is a PDF, the language ' +
          'version of a document. The body is the file itself. A grant limited to locales may ' +
          'only set those'
      })
      .input(z.object({ params: localeFileParams, body: z.file() }))
      .output(localeFileSchema),
    download: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/assets/{id}/locale-files/{purpose}/{locale}'
      })
      .input(localeFileParams)
      .output(z.file()),
    delete: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/assets/{id}/locale-files/{purpose}/{locale}'
      })
      .input(localeFileParams)
      .output(z.object({ deleted: z.literal(true) }))
  }
};

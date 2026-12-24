import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const ASSET_KINDS = ['image', 'video', 'document'] as const;
export const ASSET_SORTS = ['recent', 'largest', 'used'] as const;
export const ASSET_DUPLICATE_KINDS = ['exact', 'near'] as const;
export type AssetDuplicateKind = (typeof ASSET_DUPLICATE_KINDS)[number];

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

export const ASSET_SOURCES = ['uploaded', 'external_dam', 'migrated'] as const;
export const ASSET_LICENCES = ['owned', 'licensed', 'unknown'] as const;
export const ASSET_RIGHTS_FILTERS = ['expiring', 'expired', 'unknown'] as const;
export const ASSET_RIGHTS_STATUSES = ['ok', 'expiring', 'expired', 'unknown'] as const;

/** How many days before the end of its rights an asset counts as expiring. */
export const ASSET_EXPIRY_WARNING_DAYS = 30;

export const assetSourceSchema = z.enum(ASSET_SOURCES);
export const assetLicenceSchema = z.enum(ASSET_LICENCES);
export const assetRightsStatusSchema = z.enum(ASSET_RIGHTS_STATUSES);
export type AssetSource = z.infer<typeof assetSourceSchema>;
export type AssetLicence = z.infer<typeof assetLicenceSchema>;
export type AssetRightsStatus = z.infer<typeof assetRightsStatusSchema>;
export type AssetRightsFilter = (typeof ASSET_RIGHTS_FILTERS)[number];

export const assetExpirySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD')
  .refine(value => {
    const time = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
  }, 'Not a valid date');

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
  name: z.string().describe('The file name'),
  size: z.number().int().describe('In bytes'),
  created_at: z.string()
});

export type LocaleFile = z.infer<typeof localeFileSchema>;

export const MAX_ALT_LENGTH = 1000;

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
  source: assetSourceSchema.describe('Where the asset comes from'),
  licence: assetLicenceSchema.describe('Whether the workspace owns the asset or has a licence'),
  licence_holder: z.string().nullable().describe('Who owns the rights, when not the workspace'),
  licence_note: z.string().nullable().describe('Terms or a reference to the agreement'),
  expires_at: assetExpirySchema
    .nullable()
    .describe('The last day the asset may be used; for a document, when it is valid until'),
  rights_status: assetRightsStatusSchema.describe(
    '`expired` after `expires_at`, `expiring` within 30 days of it, `unknown` when the licence ' +
      'is unknown, otherwise `ok`'
  ),
  locale_files: z
    .array(localeFileSchema)
    .describe('The captions of a video and the language versions of a document'),
  default_alt: z
    .record(z.string(), z.string())
    .describe(
      'The default alt text of an image by locale, which its links use in a locale where they have ' +
        'none of their own. Limited to locales the caller can read; empty for other kinds'
    ),
  usage_count: z.number().int().describe('How many links to records the asset has'),
  duplicate_of: z
    .object({
      id: z.string(),
      name: z.string(),
      kind: z
        .enum(ASSET_DUPLICATE_KINDS)
        .describe('`exact`: the same file; `near`: a similar image')
    })
    .nullable()
    .describe(
      'The asset this one most likely duplicates, until merged or marked as not a duplicate'
    ),
  created_by: z
    .object({ id: z.string(), display_name: z.string() })
    .nullable()
    .describe('Who uploaded it'),
  created_at: z.string(),
  updated_at: z.string(),
  dam: z
    .object({
      connector: z.string(),
      label: z.string().describe('The name of the DAM'),
      external_id: z.string(),
      synced_at: z.string().describe('When the asset was last brought up to date'),
      missing: z.boolean().describe('The DAM no longer has it'),
      error: z.string().nullable().describe('Why the last synchronisation failed')
    })
    .nullable()
    .describe('Set when the asset is linked from a DAM, which its file, name and rights follow')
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
          rights: z
            .enum(ASSET_RIGHTS_FILTERS)
            .optional()
            .describe(
              'Assets whose rights expire within 30 days, have expired, or have an unknown licence'
            ),
          missing_alt_locale: z
            .string()
            .optional()
            .describe(
              'Images with a link that has no alt text in this locale, neither its own nor the default of the ' +
                'image, for records the caller can read in that locale'
            ),
          usage: z.enum(['unused']).optional().describe('Assets with no link to a record'),
          duplicates: z
            .enum(['possible'])
            .optional()
            .describe(
              'Assets that may duplicate another and have not been marked as not duplicates'
            ),
          sort: z.enum(ASSET_SORTS).default('recent'),
          limit: z.coerce.number().int().min(1).max(100).default(60),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(assetSchema),
          total: z.number().int(),
          counts: z
            .object({
              unused: z.number().int(),
              possible_duplicates: z.number().int()
            })
            .describe('In the whole workspace, whatever the filters')
        })
      ),
    merge: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/{id}/merge',
        description:
          'Merges a duplicate into the original: its links move to the original (dropped where ' +
          'the original already has the same link), its tags are added, as is its default alt text in ' +
          'locales where the original has none, and it is deleted. ' +
          'The caller must be able to edit every affected record or the entire merge is refused.'
      })
      .input(assetParams.extend({ into: z.string().describe('The id of the original') }))
      .output(assetSchema.describe('The original')),
    notDuplicate: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/{id}/not-duplicate',
        description: 'Says that the asset is not a duplicate, so that it is not suggested again'
      })
      .input(assetParams)
      .output(assetSchema),
    deleteUnused: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/delete-unused',
        description:
          'Deletes the assets that have no link to a record; the others are skipped and listed'
      })
      .input(workspaceParam.extend({ ids: z.array(z.string()).min(1).max(200) }))
      .output(z.object({ deleted: z.array(z.string()), skipped: z.array(z.string()) })),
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
        description:
          'Renames an asset, sets its tags, or records its source, licence and expiry; the file ' +
          'is replaced with PUT …/file'
      })
      .input(
        assetParams.extend({
          name: z.string().trim().min(1).max(255).optional(),
          tags: z.array(assetTagSchema).max(ASSET_MAX_TAGS).optional(),
          source: assetSourceSchema.optional(),
          licence: assetLicenceSchema.optional(),
          licence_holder: z.string().trim().max(200).nullable().optional(),
          licence_note: z.string().trim().max(2000).nullable().optional(),
          expires_at: assetExpirySchema.nullable().optional().describe('Null removes the expiry')
        })
      )
      .output(assetSchema),
    setDefaultAlt: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/assets/{id}/alt/{locale}',
        description:
          'Sets the default alt text of an image in a locale, which every link of the image without ' +
          'alt text of its own there uses. Null or an empty text clears it. A grant limited to ' +
          'locales may only set those'
      })
      .input(
        assetParams.extend({
          locale: z.string(),
          text: z.string().max(MAX_ALT_LENGTH).nullable()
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
  'content-disposition': z.string().optional().describe('`attachment; filename="…"` names the file')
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
          query: z
            .object({
              reuse: z
                .literal('exact')
                .optional()
                .describe('Answer with the asset that has the same file, instead of adding a copy')
            })
            .optional(),
          headers: uploadHeaders,
          body: z.file()
        })
      )
      .output(
        assetSchema.extend({
          reused: z
            .boolean()
            .optional()
            .describe('With reuse=exact: whether an asset that was there already is returned')
        })
      ),
    replace: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/assets/{id}/file',
        inputStructure: 'detailed',
        description:
          'Replaces the file of an asset, keeping its id and tags. The body is the file itself. ' +
          'A file of a kind that a role the asset is linked in does not take is refused'
      })
      .input(
        z.object({
          params: assetParams,
          headers: uploadHeaders,
          body: z.file()
        })
      )
      .output(assetSchema),
    replaceOnRecord: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/file',
        inputStructure: 'detailed',
        description:
          'Uploads a file as a new asset and gives it to one record in place of the asset it has ' +
          'by a link; other records keep the old asset. The record’s own link is pointed at the ' +
          'new asset, keeping its role, order, channels and alt text. A link of a record above is ' +
          'hidden on the record, and the new asset linked on it with the same role, channels and ' +
          'alt text. The new asset gets the default alt text of the old one. The body is the file itself. ' +
          'A file of a kind that the role does not take is refused, and nothing changes when the request fails'
      })
      .input(
        z.object({
          params: workspaceParam.extend({
            id: z.string().describe('The record'),
            link: z.string().describe('The link, on the record or on one above it')
          }),
          headers: uploadHeaders,
          body: z.file()
        })
      )
      .output(
        assetSchema.extend({
          link_id: z.string().describe('The link of the record that has the new asset')
        })
      ),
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
        description: 'A small WebP preview of an asset; 404 when it has none'
      })
      .input(assetParams)
      .output(z.file()),
    damPreview: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/dams/{connector}/preview',
        description: 'A small preview of an asset in a DAM; 404 when it has none'
      })
      .input(workspaceParam.extend({ connector: z.string(), id: z.string() }))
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
          'version of a document. The body is the file itself. Without a file name in ' +
          '`content-disposition` it is named after the asset and the locale. A grant limited to ' +
          'locales may only set those'
      })
      .input(z.object({ params: localeFileParams, headers: uploadHeaders, body: z.file() }))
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

import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { splitList } from './entitiesContract';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { scopeSchema, unscoped } from './valuesContract';

/** The job types of imports and exports, which workspace members follow on the Jobs page. */
export const IMPORT_JOB_TYPE = 'import.csv-values';
export const EXPORT_JOB_TYPE = 'export.csv-values';

/** The separator of several values in one cell: options, prices, references. */
export const CSV_LIST_SEPARATOR = '|';

export const systemSchema = z
  .string()
  .min(1)
  .max(64)
  .describe('The system whose identifiers name the records, e.g. erp or gtin');

const columnHeader = z.string().min(1).describe('The header of the column in the file');

export const attributeColumnSchema = z.object({
  kind: z.literal('attribute').optional().describe('Default'),
  column: columnHeader,
  attribute_id: z.string(),
  locale: scopeSchema.default(unscoped),
  catalog: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value_map: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Select and multi-select only: the option code for each upstream code. A code missing ' +
        'from the map is reported on its record'
    ),
  reference_system: systemSchema
    .optional()
    .describe('Entity references only: cells hold identifiers in this system instead of record ids')
});

/** Cells name categories of a tree by code, several separated by `|`; placements are only added. */
export const categoryColumnSchema = z.object({
  kind: z.literal('category'),
  column: columnHeader,
  tree_code: z.string().min(1).describe('The category tree the codes belong to')
});

/** Cells hold identifiers, in the system, of the records this record is related to. */
export const relationColumnSchema = z.object({
  kind: z.literal('relation'),
  column: columnHeader,
  relation_type_code: z.string().min(1),
  system: systemSchema,
  direction: z
    .enum(['outgoing', 'incoming'])
    .default('outgoing')
    .describe('outgoing: this record is the source of the relations; incoming: the target')
});

/**
 * The cell holds the identifier, in the system, of the parent of the record. A row that creates a
 * record makes it a variant under the parent, which must exist or come earlier in the input.
 */
export const parentColumnSchema = z.object({
  kind: z.literal('parent'),
  column: columnHeader,
  system: systemSchema
});

/**
 * Cells hold the URLs of files to link on the record in the role, several separated by `|`. The
 * files are fetched after the values are imported, and linked; what is linked stays.
 */
export const assetColumnSchema = z.object({
  kind: z.literal('asset'),
  column: columnHeader,
  role_code: z.string().min(1).describe('The asset role the files are linked in')
});

/** The mappings that are not attribute values. */
export const linkColumnSchema = z.discriminatedUnion('kind', [
  categoryColumnSchema,
  relationColumnSchema,
  parentColumnSchema,
  assetColumnSchema
]);

export const columnMappingSchema = z.union([attributeColumnSchema, linkColumnSchema]);

export const matchSchema = z.object({
  column: z.string().min(1).describe('The column holding the identifier of each record'),
  system: systemSchema
});

/** A record an unmatched row creates: a root of the type and family, in the catalogs. */
export const createRecordsSchema = z.object({
  entity_type_id: z.string(),
  family_id: z.string(),
  catalog_codes: z.array(z.string()).max(50).default([])
});

export const IMPORT_SOURCE_PREFIX = 'import';
export const sourceCodeSchema = z
  .string()
  .regex(/^[a-z0-9_.-]{1,48}$/)
  .describe(`Values are written as source ${IMPORT_SOURCE_PREFIX}:<code>`);

/** The value source a saved import source writes. */
export const importSourceValueSource = (code: string) => `${IMPORT_SOURCE_PREFIX}:${code}`;

/**
 * Values from a CSV file, matched to records by an external identifier. Either names a saved
 * source, whose mapping is used, or gives the mapping itself.
 */
export const importSpecSchema = z
  .object({
    file_id: z.string().describe('From files.upload'),
    source_id: z
      .string()
      .optional()
      .describe('A saved import source: its mapping is used and its values are its own'),
    match: matchSchema.optional().describe('Required without source_id'),
    columns: z.array(columnMappingSchema).min(1).max(500).optional(),
    source: z
      .string()
      .regex(/^import(:[a-z0-9_.-]{1,48})?$/)
      .optional()
      .describe(
        'Without source_id: the source the values are written as, default import. Values set ' +
          'by hand still win'
      ),
    clear_empty: z
      .boolean()
      .optional()
      .describe(
        "An empty cell removes the source's own value; default true with source_id, else false"
      ),
    reapply: z
      .boolean()
      .default(false)
      .describe('Applies every row, also those unchanged since the source last applied them'),
    sheet: z
      .string()
      .min(1)
      .optional()
      .describe('An Excel workbook only: the sheet to import; default the first'),
    header_row: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe('An Excel workbook only: the row holding the column names; default 1')
  })
  .refine(spec => spec.source_id !== undefined || (spec.match && spec.columns), {
    message: 'Give source_id, or match and columns'
  });

const exportSelectionSchema = z
  .object({
    entity_type_id: z.string(),
    record_filter: recordFilterInputSchema.optional(),
    view_id: z
      .string()
      .optional()
      .describe(
        'A saved view to take the filter from as it is when the export starts. Not for API tokens'
      )
  })
  .refine(
    ({ record_filter, view_id }) => (record_filter === undefined) !== (view_id === undefined),
    {
      message: 'Give either record_filter or view_id'
    }
  )
  .describe('Only the records of a type that match, with all their variants. Not with catalog');

/** One row per record, one column per attribute and locale. */
export const exportSpecSchema = z.object({
  catalog: z.string().optional().describe('Only records in this catalog'),
  selection: exportSelectionSchema.optional(),
  attribute_ids: z.array(z.string()).min(1).max(500),
  locales: z
    .array(scopeSchema)
    .min(1)
    .max(50)
    .describe(`The locales of localizable attributes; '${unscoped}' for the others alone`),
  content_catalog: scopeSchema
    .default(unscoped)
    .describe('Exports the values this catalog shows; leave out when exporting for a channel'),
  channel: scopeSchema.default(unscoped),
  identifier_system: systemSchema
    .optional()
    .describe('Adds a column with the identifier of each record in this system')
});

export const grantSchema = z.object({
  capabilities: z.array(z.string()),
  scope: z
    .object({
      catalogs: z.array(z.string()).optional(),
      locales: z.array(z.string()).optional(),
      attributeGroups: z.array(z.string()).optional()
    })
    .optional()
});

/**
 * What the job of a run receives. Runs act with the rights of the user who started them, looked
 * up when they run, narrowed to their reach: what the caller who started the run could do with
 * data then, which for an API token is within its grant. Only those who have all of that reach
 * may use the files and errors of the run, or control it.
 */
export const importFormatSchema = z.enum(['csv', 'json', 'bmecat']);

export const importPayloadSchema = z.object({
  file_id: z.string(),
  /** A CSV file with a header, or JSON records one per line */
  format: importFormatSchema.default('csv'),
  source_id: z.string().nullable().default(null),
  match: matchSchema,
  columns: z.array(columnMappingSchema),
  create: createRecordsSchema.nullable().default(null),
  source: z.string(),
  clear_empty: z.boolean().default(false),
  reapply: z.boolean().default(false),
  /** Rows are applied again when the mapping they were applied with changes. */
  mapping_hash: z.string().default(''),
  reach: z.array(grantSchema).nullable().default(null),
  /** Only in runs stored before `reach`, when a token started them */
  token_grant: grantSchema.nullable().default(null),
  /** The API token that started the import, recorded as the provenance of its values */
  token_id: z.string().nullable().default(null)
});
export const exportPayloadSchema = exportSpecSchema.extend({
  /** With the filter of the view, when one was chosen */
  selection: z.object({ entity_type_id: z.string(), record_filter: recordFilterSchema }).optional(),
  reach: z.array(grantSchema).nullable().default(null),
  token_grant: grantSchema.nullable().default(null)
});

/** The run that fetches the files an import named by URL. */
export const ASSET_FETCH_JOB_TYPE = 'import.assets';

export const assetFetchPayloadSchema = importPayloadSchema.extend({
  import_run_id: z.string(),
  /** The name of the imported file */
  file_name: z.string()
});
export type AssetFetchPayload = z.infer<typeof assetFetchPayloadSchema>;

export const transferKindSchema = z.enum(['import', 'export', 'bulk']);
const transferStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);

const transferFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number().int()
});

const filePreviewSchema = z.object({
  columns: z.array(z.string()),
  sample_rows: z.array(z.array(z.string())),
  row_count: z.number().int()
});

const uploadedFileSchema = transferFileSchema.extend({
  ...filePreviewSchema.shape,
  sheets: z
    .array(z.string())
    .nullable()
    .default(null)
    .describe('An Excel workbook: its sheets; the preview is of the first. Null for CSV'),
  sheet: z.string().nullable().default(null).describe('The sheet the preview is of'),
  header_row: z.number().int().nullable().default(null).describe('The row the columns are from')
});

export const transferRunSchema = z.object({
  id: z.string(),
  kind: transferKindSchema,
  status: transferStatusSchema,
  name: z.string().describe('The file imported or the export written'),
  created_by: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  attempt_count: z.number().int(),
  progress: z.object({
    total: z.number().int().nullable(),
    done: z.number().int(),
    changed: z.number().int(),
    failed: z.number().int().describe('Records with at least one error'),
    unchanged: z
      .number()
      .int()
      .describe('Records skipped as they are unchanged since the source last applied them'),
    proposed: z
      .number()
      .int()
      .describe('Records with values proposed for review, as the change policy requires')
  }),
  error: z.string().nullable().describe('Why the run as a whole stopped'),
  file: transferFileSchema.nullable().describe('The file imported, or the one an export wrote'),
  cancel_requested: z.boolean(),
  can_manage: z
    .boolean()
    .describe(
      'The caller may see its errors and files: they started it or manage the workspace, and can ' +
        'view all the data it was started with access to'
    ),
  can_cancel: z.boolean(),
  can_resume: z.boolean().describe('Failed or cancelled: it continues where it stopped'),
  can_undo: z.boolean().describe('A finished bulk action whose changes have not been undone'),
  undo_of: z.string().nullable().describe('For an undo: the bulk action it undoes'),
  undo_run_id: z.string().nullable().describe('For a bulk action: the run that undoes it'),
  decides_run: z
    .string()
    .nullable()
    .describe('For the approval or rejection of what a run proposed: that run'),
  ai_content_generation: z
    .boolean()
    .default(false)
    .describe(
      'A bulk run generating AI content proposals; its changed count is records with suggestions'
    ),
  ai_extraction: z
    .boolean()
    .default(false)
    .describe(
      'A bulk run that extracts values from files; its changed count is records with suggestions'
    ),
  ai_tagging: z
    .boolean()
    .default(false)
    .describe(
      'A bulk run that suggests tags of assets; its records are assets and its changed count those with suggestions'
    ),
  ai_classification: z
    .boolean()
    .describe(
      'A bulk run that asks AI to classify records: it changes nothing, and its changed count is of records it proposed something for'
    )
});

const recordErrorSchema = z.object({
  seq: z.number().int(),
  record_ref: z
    .string()
    .describe('Where the record is in the input, e.g. row 12 of a file or record 3 of a push'),
  record_key: z.string().nullable().describe('The identifier of the record in the input'),
  entity_id: z.string().nullable(),
  field: z.string().nullable().describe('attribute code, locale and channel of the value'),
  code: z
    .string()
    .describe(
      'e.g. missing_identifier, unknown_record, invalid_value, unmapped_value, ' +
        'unknown_reference, create_failed, forbidden, unknown_category, ' +
        'unknown_relation_target, relation_failed, unknown_parent, parent_mismatch, ' +
        'variant_failed, must_propose, asset_fetch_failed, asset_rejected, asset_link_failed'
    ),
  message: z.string()
});

/** The most records one push carries; more are sent in several pushes. */
export const MAX_PUSHED_RECORDS = 1000;

/** Records an upstream system pushes through a saved import source. */
export const pushSpecSchema = z.object({
  records: z
    .array(z.record(z.string(), z.unknown()))
    .min(1)
    .max(MAX_PUSHED_RECORDS)
    .describe(
      'JSON objects. The identifier and each mapped column are top-level properties, named as ' +
        'the columns of the source. A string is read as a CSV cell would be; other values take ' +
        'the form of the value API. A property left out keeps the value; null, an empty string ' +
        "or an empty list removes the source's own value"
    ),
  reapply: z
    .boolean()
    .default(false)
    .describe('Applies every record, also those unchanged since the source last applied them')
});

const workspaceParam = z.object({ workspace: z.string() });
const runParams = workspaceParam.extend({ id: z.string() });

/**
 * Imports, exports and bulk actions run as jobs in the workspace; their progress is visible to its
 * members.
 */
export const transfersContract = {
  transfers: {
    files: {
      upload: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/files',
          description:
            'Stores a CSV file or Excel workbook (.xlsx) to import, with its header and first ' +
            'rows to map. A workbook is read from the first sheet; preview another'
        })
        .input(workspaceParam.extend({ file: z.file() }))
        .output(uploadedFileSchema),
      preview: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/files/{id}/preview',
          description:
            'The columns and first rows of a sheet of an uploaded Excel workbook, with the row ' +
            'holding the column names'
        })
        .input(
          workspaceParam.extend({
            id: z.string(),
            sheet: z.string().min(1),
            header_row: z.number().int().min(1).max(1000).default(1)
          })
        )
        .output(uploadedFileSchema)
    },
    imports: {
      start: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/imports'
        })
        .input(z.intersection(workspaceParam, importSpecSchema))
        .output(transferRunSchema),
      bmecat: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/imports/bmecat',
          successStatus: 202,
          description:
            'Imports a BMEcat 2005 catalog with the mapping of a saved import source. Articles are records; the ' +
            'source names the fields of an article (supplier_aid, description_short, description_long, ean, ' +
            'manufacturer_name, price_amount, image_url and more). ETIM classes and features are mapped by ' +
            'themselves: the class of an article is placed in the ETIM tree and gives the record the family of ' +
            'the class, and each feature fills the attribute that activating the class made.'
        })
        .input(
          workspaceParam.extend({
            source_id: z.string().describe('The import source whose mapping is used'),
            file: z.file(),
            reapply: z.boolean().optional()
          })
        )
        .output(
          z.object({
            run: transferRunSchema,
            articles: z.number().int(),
            etim_classes: z.array(z.string()),
            skipped_features: z
              .array(z.string())
              .describe(
                'ETIM features without an attribute: activate their classes and import again'
              )
          })
        ),
      push: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/import-sources/{id}/records',
          description:
            'Starts an import of JSON records with the mapping of a saved import source, for ' +
            'upstream systems using an API token. The run is followed like any import'
        })
        .input(workspaceParam.extend({ id: z.string(), ...pushSpecSchema.shape }))
        .output(transferRunSchema)
    },
    exports: {
      start: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/exports',
          description: 'Starts a job that writes what the caller can see; it changes no data'
        })
        .input(
          workspaceParam
            .extend(exportSpecSchema.shape)
            .refine(({ catalog, selection }) => catalog === undefined || selection === undefined, {
              message: 'Give either catalog or selection'
            })
        )
        .output(transferRunSchema)
    },
    runs: {
      list: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/transfers/runs'
        })
        .input(
          workspaceParam.extend({
            status: transferStatusSchema.optional(),
            kind: z
              .string()
              .transform(splitList)
              .pipe(z.array(transferKindSchema))
              .optional()
              .describe(
                `Comma separated: ${transferKindSchema.options.join(', ')}; all when left out`
              ),
            limit: z.coerce.number().int().min(1).max(100).default(25),
            offset: z.coerce.number().int().min(0).default(0)
          })
        )
        .output(
          z.object({
            items: z.array(transferRunSchema),
            total: z.number().int()
          })
        ),
      get: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/transfers/runs/{id}'
        })
        .input(runParams)
        .output(transferRunSchema),
      errors: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/transfers/runs/{id}/errors'
        })
        .input(
          runParams.extend({
            after: z.coerce.number().int().min(0).default(0).describe('The last seq seen'),
            limit: z.coerce.number().int().min(1).max(500).default(100)
          })
        )
        .output(
          z.object({
            items: z.array(recordErrorSchema),
            next: z.number().int().nullable().describe('Pass as after for more')
          })
        ),
      errorReport: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/transfers/runs/{id}/errors.csv',
          description: 'All record errors as CSV'
        })
        .input(runParams)
        .output(z.file()),
      download: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/transfers/runs/{id}/file',
          description: 'The file the run imported or exported'
        })
        .input(runParams)
        .output(z.file()),
      cancel: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/runs/{id}/cancel',
          description:
            'For the user who started it or a workspace administrator, with all the access to ' +
            'data it was started with'
        })
        .input(runParams)
        .output(transferRunSchema),
      resume: oc
        .meta(access({ capability: 'data.edit', proposes: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/transfers/runs/{id}/resume',
          description:
            'Continues a failed or cancelled run where it stopped. For the user who started it ' +
            'or a workspace administrator, with all the access to data it was started with'
        })
        .input(runParams)
        .output(transferRunSchema)
    }
  }
};

export type TransferRun = z.infer<typeof transferRunSchema>;
export type TransferRecordError = z.infer<typeof recordErrorSchema>;
export type TransferKind = z.infer<typeof transferKindSchema>;
export type ImportSpec = z.input<typeof importSpecSchema>;
export type ExportSpec = z.input<typeof exportSpecSchema>;
export type ImportPayload = z.infer<typeof importPayloadSchema>;
export type ImportFormat = z.infer<typeof importFormatSchema>;
export type PushSpec = z.input<typeof pushSpecSchema>;
export type ColumnMapping = z.input<typeof columnMappingSchema>;
export type CreateRecords = z.infer<typeof createRecordsSchema>;
export type ExportPayload = z.infer<typeof exportPayloadSchema>;
export type UploadedFile = z.infer<typeof uploadedFileSchema>;

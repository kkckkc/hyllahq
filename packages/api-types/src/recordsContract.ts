import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import {
  entitySchema,
  entitySearchFilterShape,
  isInOneForm,
  ONE_FORM_MESSAGE,
  recordSearchShape,
  splitList
} from './entitiesContract';
import { entityStatusSchema } from './recordBasics';
import { scopeSchema, unscoped } from './valuesContract';

/** The most records one bulk call reads or writes; more are sent in several calls. */
export const BULK_MAX_RECORDS = 500;
/** The most values one bulk write carries, over all its records. */
export const BULK_MAX_VALUES = 10_000;

/** What a record item holds besides its system fields. */
export const RECORD_PARTS = ['values', 'identifiers', 'catalogs'] as const;
export type RecordPart = (typeof RECORD_PARTS)[number];

const workspaceParam = z.object({ workspace: z.string() });

const identifierSchema = z.object({
  system: z.string().min(1).describe('The identifier system, such as erp or gtin'),
  id: z.string().min(1)
});

const recordValueSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema,
  value: z.unknown(),
  source: z.string().describe('The source of the value, such as `ui` or `import:erp`')
});

export const recordItemSchema = entitySchema.extend({
  identifiers: z.array(identifierSchema).optional(),
  catalogs: z
    .array(z.string())
    .optional()
    .describe('Effective catalog codes, including inherited memberships'),
  values: z
    .array(recordValueSchema)
    .optional()
    .describe(
      'The value that wins at each address the record sets itself. Values inherited from a ' +
        'parent are on the parent, and fallback locales are not applied'
    )
});

export type RecordItem = z.infer<typeof recordItemSchema>;

const readOptions = {
  include: z
    .string()
    .transform(splitList)
    .pipe(z.array(z.enum(RECORD_PARTS)))
    .optional()
    .describe(`Comma separated: ${RECORD_PARTS.join(', ')}. All of them when left out`),
  locales: z
    .string()
    .transform(splitList)
    .optional()
    .describe('Comma separated locale codes: only values at these, and locale-independent ones')
};

/** Finds a record by its id or by an external identifier. */
export const recordMatchSchema = z.union([
  z.object({ id: z.string() }),
  z.object({ identifier: identifierSchema })
]);

export type RecordMatch = z.infer<typeof recordMatchSchema>;

const bulkValueSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema.default(unscoped),
  catalog: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value: z.unknown().describe('null removes the value')
});

const bulkRecordSchema = z.object({
  ref: z
    .string()
    .max(200)
    .optional()
    .describe('Anything the client wants back with the result of the record'),
  match: recordMatchSchema,
  create: z
    .object({
      entity_type_id: z.string(),
      family_id: z.string().optional().describe('Defaults to the default family'),
      variant_definition_id: z.string().optional(),
      parent: recordMatchSchema
        .optional()
        .describe('For a variant; may be a record created earlier in the same call'),
      axis_values: z.record(z.string(), z.unknown()).default({}),
      status: entityStatusSchema.default('draft'),
      catalog_codes: z.array(z.string()).default([])
    })
    .optional()
    .describe(
      'Creates the record when nothing matches; matched by identifier, the identifier is attached'
    ),
  status: entityStatusSchema.optional().describe('Sets the status of a record that exists'),
  values: z.array(bulkValueSchema).default([])
});

export type BulkRecord = z.infer<typeof bulkRecordSchema>;

const bulkChangeSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema,
  before: z.unknown().describe('The value before; null when there was none'),
  after: z.unknown().describe('The value after; null when it is removed')
});

export type BulkChange = z.infer<typeof bulkChangeSchema>;

export const BULK_RESULT_STATUSES = ['created', 'updated', 'unchanged', 'error'] as const;

const bulkResultSchema = z.object({
  index: z.number().int().describe('The position of the record in the request'),
  ref: z.string().optional(),
  status: z.enum(BULK_RESULT_STATUSES),
  id: z.string().optional().describe('The record, unless it could not be found or created'),
  error: z
    .object({
      code: z.string().describe('not_found, forbidden, invalid or conflict'),
      message: z.string(),
      field_errors: z
        .record(z.string(), z.string())
        .optional()
        .describe('The message per value, keyed `attribute_id:locale:channel`')
    })
    .optional(),
  changes: z
    .array(bulkChangeSchema)
    .optional()
    .describe('The values that would change; only for a dry run')
});

export type BulkResult = z.infer<typeof bulkResultSchema>;

/**
 * Many records in one call, for systems that read or write the catalogue in bulk. Reads page
 * through records with their values, identifiers and catalogs; writes create or update records
 * and their values, each record on its own, so one bad record does not stop the rest.
 */
export const recordsContract = {
  records: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/records',
        description:
          'Pages through records, roots and variants, in id order. Start the change feed at ' +
          '`position` to follow what changes after the read'
      })
      .input(
        workspaceParam
          .extend({
            entity_type_id: z.string().optional(),
            ...recordSearchShape,
            catalog: entitySearchFilterShape.catalog.describe(
              'Only records effectively in this catalog'
            ),
            parent_id: z.string().optional(),
            root_matches: z
              .enum(['true', 'false'])
              .optional()
              .describe(
                'Filters pick root records as the record search does, and include their visible variants within any ' +
                  'requested catalog or channel. Needs entity_type_id; record_filter, q, outdated_locale and completeness need this'
              ),
            after: z.string().optional().describe('The `next` of the previous page'),
            limit: z.coerce.number().int().min(1).max(BULK_MAX_RECORDS).default(100),
            ...readOptions
          })
          .refine(isInOneForm, { message: ONE_FORM_MESSAGE })
      )
      .output(
        z.object({
          items: z.array(recordItemSchema),
          next: z
            .string()
            .nullable()
            .describe('Pass as `after` for the next page; null at the end'),
          position: z.number().int().describe('The change feed position before the page was read')
        })
      ),
    lookup: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/records/lookup',
        description: 'Reads records by id or by external identifier, in the order asked for'
      })
      .input(
        workspaceParam.extend({
          match: z.array(recordMatchSchema).min(1).max(BULK_MAX_RECORDS),
          ...readOptions
        })
      )
      .output(
        z.object({
          items: z.array(recordItemSchema),
          missing: z
            .array(recordMatchSchema)
            .describe('What matched no record, or one out of reach')
        })
      ),
    bulk: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/records/bulk',
        description:
          'Creates or updates records and their values in order. Each record is written on its ' +
          'own, as one version: when one fails nothing of it is kept, and the others go on. ' +
          'Unchanged values are skipped, so sending the same call again is safe'
      })
      .input(
        workspaceParam.extend({
          dry_run: z
            .boolean()
            .default(false)
            .describe(
              'Runs every check and reports what would change, with the values before and after, ' +
                'but saves nothing'
            ),
          records: z
            .array(bulkRecordSchema)
            .min(1)
            .max(BULK_MAX_RECORDS)
            .refine(
              records =>
                records.reduce((sum, record) => sum + record.values.length, 0) <= BULK_MAX_VALUES,
              { message: `At most ${BULK_MAX_VALUES} values in one call` }
            )
        })
      )
      .output(
        z.object({
          results: z.array(bulkResultSchema),
          counts: z.record(z.enum(BULK_RESULT_STATUSES), z.number().int())
        })
      )
  }
};

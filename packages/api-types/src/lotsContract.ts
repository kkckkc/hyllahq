import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { BULK_MAX_RECORDS, BULK_MAX_VALUES } from './recordsContract';
import { scopeSchema, unscoped } from './valuesContract';

/** What a lot is: a batch (a production run) or a serial item (one physical unit). */
export const LOT_KINDS = ['batch', 'serial'] as const;
export const lotKindSchema = z.enum(LOT_KINDS);
export type LotKind = z.infer<typeof lotKindSchema>;

export const LOT_STATUSES = ['active', 'archived'] as const;
export const lotStatusSchema = z.enum(LOT_STATUSES);

const workspaceParam = z.object({ workspace: z.string() });

const lotCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('The batch or serial number; unique per product or variant and kind');

const identifierSchema = z.object({
  system: z.string().min(1).describe('The identifier system, such as erp or sscc'),
  id: z.string().min(1)
});

export const lotValueSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  channel: scopeSchema,
  value: z.unknown()
});

export const lotSchema = z.object({
  id: z.string(),
  kind: lotKindSchema,
  entity_id: z.string().describe('The product or variant the lot belongs to'),
  code: lotCodeSchema,
  parent_lot_id: z
    .string()
    .nullable()
    .describe('The batch a serial item belongs to; a batch of the same record'),
  status: lotStatusSchema,
  identifiers: z.array(identifierSchema),
  values: z.array(lotValueSchema),
  created_at: z.string(),
  updated_at: z.string()
});

export type Lot = z.infer<typeof lotSchema>;

const lotValueInputSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value: z.unknown().describe('null removes the value')
});

export type LotValueInput = z.infer<typeof lotValueInputSchema>;

export const lotKindSettingsSchema = z.object({
  kind: lotKindSchema,
  group_ids: z
    .array(z.string())
    .describe('The attribute groups whose attributes batches or serial items of the kind carry')
});

export const lotMatchSchema = z.union([
  z.object({ id: z.string() }),
  z.object({ entity_id: z.string(), kind: lotKindSchema, code: z.string() }),
  z.object({ identifier: identifierSchema })
]);

export type LotMatch = z.infer<typeof lotMatchSchema>;

const bulkLotSchema = z.object({
  ref: z.string().max(200).optional().describe('Anything the client wants back with the result'),
  match: lotMatchSchema,
  create: z
    .object({
      entity_id: z.string(),
      kind: lotKindSchema,
      code: lotCodeSchema,
      parent_code: z
        .string()
        .optional()
        .describe('The code of the batch of the same record, for a serial item')
    })
    .optional()
    .describe('Creates the lot when nothing matches; matched by identifier it is attached'),
  status: lotStatusSchema.optional(),
  identifiers: z.array(identifierSchema).default([]).describe('Added to the lot when not there'),
  values: z.array(lotValueInputSchema).default([])
});

export type BulkLot = z.infer<typeof bulkLotSchema>;

export const LOT_BULK_STATUSES = ['created', 'updated', 'unchanged', 'error'] as const;

const bulkResultSchema = z.object({
  index: z.number().int(),
  ref: z.string().optional(),
  status: z.enum(LOT_BULK_STATUSES),
  id: z.string().optional(),
  error: z
    .object({
      code: z.string().describe('not_found, forbidden, invalid or conflict'),
      message: z.string(),
      field_errors: z
        .record(z.string(), z.string())
        .optional()
        .describe('The message per value, keyed `attribute_id:locale:channel`')
    })
    .optional()
});

export type LotBulkResult = z.infer<typeof bulkResultSchema>;

/**
 * Batches and serial items of products and variants. They are kept apart from records, so that
 * any number of them leaves the record list and search as fast as before.
 */
export const lotsContract = {
  lots: {
    kinds: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/lot-kinds',
        description: 'Which attribute groups batches and serial items carry'
      })
      .input(workspaceParam)
      .output(z.object({ kinds: z.array(lotKindSettingsSchema) })),
    setKind: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/lot-kinds/{kind}',
        description: 'Sets the attribute groups of a kind of lot'
      })
      .input(workspaceParam.extend({ kind: lotKindSchema, group_ids: z.array(z.string()) }))
      .output(lotKindSettingsSchema),
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/lots',
        description:
          'Pages through lots in id order. A user whose access is limited to catalogs must name ' +
          'the `entity_id`'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string().optional(),
          kind: lotKindSchema.optional(),
          code: z.string().optional(),
          status: lotStatusSchema.optional(),
          after: z.string().optional().describe('The `next` of the previous page'),
          limit: z.coerce.number().int().min(1).max(BULK_MAX_RECORDS).default(100)
        })
      )
      .output(
        z.object({
          items: z.array(lotSchema),
          next: z.string().nullable().describe('Pass as `after` for the next page; null at the end')
        })
      ),
    count: oc
      .meta(access({ capability: 'data.view', entity: ['entity_id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{entity_id}/lot-counts',
        description: 'How many batches and serial items a record has'
      })
      .input(workspaceParam.extend({ entity_id: z.string() }))
      .output(z.object({ batch: z.number().int(), serial: z.number().int() })),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/lots/{id}' })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(lotSchema),
    create: oc
      .meta(access({ capability: 'data.edit', entity: ['entity_id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{entity_id}/lots',
        successStatus: 201,
        description: 'Records a batch or serial item under a product or variant'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string(),
          kind: lotKindSchema,
          code: lotCodeSchema,
          parent_lot_id: z.string().optional(),
          identifiers: z.array(identifierSchema).default([]),
          values: z.array(lotValueInputSchema).default([])
        })
      )
      .output(lotSchema),
    update: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/lots/{id}',
        description: 'Changes the status or values of a lot; a null value removes it'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          status: lotStatusSchema.optional(),
          values: z.array(lotValueInputSchema).default([])
        })
      )
      .output(lotSchema),
    delete: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/lots/{id}',
        description:
          'Deletes a lot, its values and identifiers; refused while serial items belong to it'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.object({ ok: z.literal(true) })),
    bulk: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/lots/bulk',
        description:
          'Creates or updates lots, their identifiers and values in order. Each lot is written ' +
          'on its own, so one that fails does not stop the others. Unchanged values are skipped, ' +
          'so sending the same call again is safe'
      })
      .input(
        workspaceParam.extend({
          dry_run: z.boolean().default(false).describe('Runs every check but saves nothing'),
          lots: z
            .array(bulkLotSchema)
            .min(1)
            .max(BULK_MAX_RECORDS)
            .refine(
              lots => lots.reduce((sum, lot) => sum + lot.values.length, 0) <= BULK_MAX_VALUES,
              { message: `At most ${BULK_MAX_VALUES} values in one call` }
            )
        })
      )
      .output(
        z.object({
          results: z.array(bulkResultSchema),
          counts: z.record(z.enum(LOT_BULK_STATUSES), z.number().int())
        })
      )
  }
};

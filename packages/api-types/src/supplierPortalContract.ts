import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { changeRequestStatusSchema } from './changeRequestsContract';
import { dataRequestStatusSchema } from './suppliersContract';
import { scopeSchema } from './valuesContract';

const requestParam = z.object({ request_id: z.string() });

export const portalRequestSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  workspace_name: z.string(),
  supplier_name: z.string(),
  name: z.string(),
  due_date: z.string().nullable(),
  status: dataRequestStatusSchema,
  product_count: z.number().int(),
  sent_count: z.number().int(),
  rejected_count: z.number().int()
});

/** What the supplier sends for one value. */
export const portalItemSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  value: z.unknown().describe('The value; null removes the value set by hand')
});
export type PortalItem = z.infer<typeof portalItemSchema>;

export const PORTAL_MAX_ITEMS = 500;
export const PORTAL_FILE_BATCH_SIZE = 50;

const rowErrorSchema = z.object({
  column: z.string().nullable(),
  message: z.string()
});

const fileRowSchema = z.object({
  row: z.number().int().positive(),
  entity_id: z.string(),
  items: z.array(portalItemSchema).max(PORTAL_MAX_ITEMS),
  status: z.enum(['ready', 'error', 'skipped']),
  errors: z.array(rowErrorSchema)
});

const filePreviewSchema = z.object({
  sheets: z.array(z.string()).nullable(),
  sheet: z.string().nullable(),
  header_row: z.number().int().nullable(),
  file_errors: z.array(z.string()),
  rows: z.array(fileRowSchema)
});
export type PortalFilePreview = z.infer<typeof filePreviewSchema>;
export type PortalFileRow = z.infer<typeof fileRowSchema>;

const fileSubmissionResultSchema = z.object({
  row: z.number().int().positive(),
  entity_id: z.string(),
  status: z.enum(['pending', 'error']),
  errors: z.array(rowErrorSchema)
});
export type PortalFileSubmissionResult = z.infer<typeof fileSubmissionResultSchema>;

export const portalAttributeSchema = z.object({
  id: z.string(),
  code: z.string(),
  label: z.string(),
  description: z.string(),
  type: z.string(),
  config: z.unknown(),
  localizable: z.boolean()
});

export const portalProductSchema = z.object({
  id: z.string(),
  title: z.string(),
  values: z
    .array(portalItemSchema.extend({ current: z.boolean().describe('Set on the record now') }))
    .describe('What the supplier sent last, or else the values set on the record'),
  submission: z
    .object({
      status: changeRequestStatusSchema,
      comment: z.string().nullable().describe('Why the team rejected it'),
      errors: z.record(z.string(), z.string()).describe('Messages by `attribute:locale`'),
      decided_at: z.string().nullable()
    })
    .nullable()
});

export const portalRequestDetailSchema = portalRequestSchema.extend({
  instructions: z.string(),
  attributes: z.array(portalAttributeSchema),
  locales: z.array(z.string()),
  products: z.array(portalProductSchema)
});
export type PortalRequestDetail = z.infer<typeof portalRequestDetailSchema>;

/**
 * The supplier portal: what people of a supplier may do. They see their own records and the
 * values asked for, and what they send is reviewed before it is applied.
 */
export const supplierPortalContract = {
  supplierPortal: {
    requests: oc
      .meta(access('supplier'))
      .route({ method: 'GET', path: '/supplier/requests' })
      .output(z.array(portalRequestSchema)),
    request: oc
      .meta(access('supplier'))
      .route({ method: 'GET', path: '/supplier/requests/{request_id}' })
      .input(requestParam)
      .output(portalRequestDetailSchema),
    template: oc
      .meta(access('supplier'))
      .route({ method: 'GET', path: '/supplier/requests/{request_id}/template' })
      .input(requestParam)
      .output(z.object({ filename: z.string(), content: z.string() })),
    previewFile: oc
      .meta(access('supplier'))
      .route({
        method: 'POST',
        path: '/supplier/requests/{request_id}/file/preview',
        description:
          'Reads a request template as CSV or XLSX and validates its rows without submitting them'
      })
      .input(
        requestParam.extend({
          file: z.file(),
          sheet: z.string().min(1).optional(),
          header_row: z.coerce.number<number>().int().min(1).max(1000).optional()
        })
      )
      .output(filePreviewSchema),
    submitRows: oc
      .meta(access('supplier'))
      .route({
        method: 'POST',
        path: '/supplier/requests/{request_id}/file/submit',
        description:
          'Sends confirmed rows for review, validating each again and reporting its result'
      })
      .input(
        requestParam.extend({
          rows: z
            .array(
              z.object({
                row: z.number().int().positive(),
                entity_id: z.string(),
                items: z.array(portalItemSchema).min(1).max(PORTAL_MAX_ITEMS)
              })
            )
            .min(1)
            .max(PORTAL_FILE_BATCH_SIZE)
        })
      )
      .output(z.array(fileSubmissionResultSchema)),
    validate: oc
      .meta(access('supplier'))
      .route({
        method: 'POST',
        path: '/supplier/requests/{request_id}/validate',
        description:
          'Checks values as the team would when it reviews them, without sending anything. ' +
          'Returns a message by `attribute:locale` for each value that would be refused'
      })
      .input(
        requestParam.extend({
          entity_id: z.string(),
          items: z.array(portalItemSchema).max(PORTAL_MAX_ITEMS)
        })
      )
      .output(z.object({ errors: z.record(z.string(), z.string()) })),
    submit: oc
      .meta(access('supplier'))
      .route({
        method: 'POST',
        path: '/supplier/requests/{request_id}/submit',
        description:
          'Sends the values of a record for review. Sending again after a rejection replaces ' +
          'what was sent. Refused while an earlier submission still waits for review'
      })
      .input(
        requestParam.extend({
          entity_id: z.string(),
          items: z.array(portalItemSchema).min(1).max(PORTAL_MAX_ITEMS)
        })
      )
      .output(z.object({ status: changeRequestStatusSchema }))
  }
};

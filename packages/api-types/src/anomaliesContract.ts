import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const ANOMALY_SCAN_JOB_TYPE = 'anomalies.scan';

export const anomalyKinds = ['outlier', 'spelling_variant', 'sibling_mismatch'] as const;

export type AnomalyKind = (typeof anomalyKinds)[number];

const unitHintSchema = z.union([
  z.object({ unit: z.string().describe('The unit that was probably meant') }),
  z.object({
    factor: z.number().describe('The value is about this many times what was probably meant')
  })
]);

export const anomalyDetailSchema = z.object({
  expected: z
    .unknown()
    .describe(
      'What the value was compared with, shaped like a value of the attribute: the median of the ' +
        'others for an outlier (one price for prices), otherwise what the others have'
    ),
  peers: z.number().int().describe('How many records the value was compared with'),
  unit_hint: unitHintSchema.optional()
});

export type AnomalyDetail = z.infer<typeof anomalyDetailSchema>;

const anomalySchema = z.object({
  id: z.string(),
  kind: z.enum(anomalyKinds),
  entity_id: z.string(),
  entity_type_id: z.string(),
  title: z.string().nullable(),
  attribute_id: z.string(),
  locale: z.string().describe("'' when the value has none"),
  catalog: z.string().describe("'' when the value has none"),
  channel: z.string().describe("'' when the value has none"),
  currency: z.string().describe("The currency of the suspicious price; '' for other values"),
  value: z.unknown(),
  detail: anomalyDetailSchema
    .partial({ expected: true, peers: true })
    .describe(
      'What it was compared with is left out for those who cannot view the whole workspace'
    ),
  detected_at: z.iso.datetime()
});

export type Anomaly = z.infer<typeof anomalySchema>;

const workspaceParam = z.object({ workspace: z.string() });

const idsInput = workspaceParam.extend({ ids: z.array(z.string()).min(1).max(500) });

export const anomaliesContract = {
  anomalies: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/anomalies',
        description:
          'Suspicious values found by the last scan: outliers, inconsistent spellings and ' +
          'variants that differ from their siblings'
      })
      .input(
        workspaceParam.extend({
          status: z.enum(['open', 'dismissed']).default('open'),
          kind: z.enum(anomalyKinds).optional(),
          entity_type_id: z.string().optional(),
          attribute_id: z.string().optional(),
          page: z.coerce.number().int().min(1).default(1),
          page_size: z.coerce.number().int().min(1).max(200).default(50)
        })
      )
      .output(
        z.object({
          items: z.array(anomalySchema),
          total: z.number().int(),
          scanned_at: z.iso.datetime().nullable(),
          scanning: z.boolean().describe('True while a requested scan is waiting or running')
        })
      ),
    dismiss: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/anomalies/dismiss',
        description: 'Hides findings until the value they are about changes'
      })
      .input(idsInput)
      .output(z.object({ success: z.literal(true) })),
    restore: oc
      .meta(access({ capability: 'data.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/anomalies/restore' })
      .input(idsInput)
      .output(z.object({ success: z.literal(true) })),
    scan: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/anomalies/scan',
        description: 'Asks for the values to be scanned now; the scan runs in the background'
      })
      .input(workspaceParam)
      .output(z.object({ run_id: z.string() }))
  }
};

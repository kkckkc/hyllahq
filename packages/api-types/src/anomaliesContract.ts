import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const ANOMALY_SCAN_JOB_TYPE = 'anomalies.scan';

/** The job type of the AI check of one workspace, which follows a scan. */
export const ANOMALY_AI_JOB_TYPE = 'anomalies.ai_check';

/** The most fixes one call applies. */
export const ANOMALY_APPLY_MAX = 100;

/** The kind of finding that comes from an AI model; all others are statistical. */
export const AI_ANOMALY_KIND = 'semantic_mismatch';

export const anomalyKinds = [
  'outlier',
  'spelling_variant',
  'sibling_mismatch',
  AI_ANOMALY_KIND
] as const;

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
    .optional()
    .describe(
      'What the value was compared with, shaped like a value of the attribute: the median of the ' +
        'others for an outlier (one price for prices), otherwise what the others have. Left out for ' +
        'an AI finding'
    ),
  peers: z.number().int().optional().describe('How many records the value was compared with'),
  unit_hint: unitHintSchema.optional(),
  fix: z
    .object({ value: z.unknown() })
    .optional()
    .describe('What the value can be replaced with, when that is obvious; see `apply`'),
  reason: z.string().optional().describe('What the AI model says is wrong, for an AI finding'),
  model: z.string().optional().describe('The AI model that made the finding')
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
  related_attribute_id: z
    .string()
    .nullable()
    .describe('The attribute whose value it contradicts, for an AI finding'),
  detail: anomalyDetailSchema.describe(
    'What it was compared with, and what says so or comes from it, is left out for those who ' +
      'cannot view the whole workspace'
  ),
  detected_at: z.iso.datetime()
});

export type Anomaly = z.infer<typeof anomalySchema>;

export const anomalyApplyResultSchema = z.object({
  id: z.string(),
  status: z.enum(['applied', 'proposed', 'failed']),
  error: z.string().nullable()
});

export type AnomalyApplyResult = z.infer<typeof anomalyApplyResultSchema>;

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
          'Suspicious values found by the last scan: outliers, inconsistent spellings, ' +
          'variants that differ from their siblings and, when the AI check is on, values that ' +
          'contradict another value of the record (`semantic_mismatch`)'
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
          scanning: z.boolean().describe('True while a requested scan is waiting or running'),
          ai: z
            .object({
              waiting: z
                .number()
                .int()
                .describe('Records left for the next scan, as each checks a limited number')
            })
            .nullable()
            .describe('The AI check; null when it is off')
        })
      ),
    apply: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/anomalies/apply',
        description:
          'Replaces values with the fixes of their findings. For values the change policy makes ' +
          'the caller propose, a change request per record is submitted for approval instead'
      })
      .input(workspaceParam.extend({ ids: z.array(z.string()).min(1).max(ANOMALY_APPLY_MAX) }))
      .output(z.object({ results: z.array(anomalyApplyResultSchema) })),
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

import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { assetKindSchema } from './assetsContract';

export const READINESS_STATUSES = ['ready', 'warning', 'blocked'] as const;
export const readinessStatusSchema = z.enum(READINESS_STATUSES);
export type ReadinessStatus = z.infer<typeof readinessStatusSchema>;

/**
 * What an issue is about. required: a value the channel requires is missing; fallback: it is
 * missing in the locale but a fallback locale supplies it; invalid: a value breaks a rule;
 * rule_warning: a value breaks a rule that only warns; check: the record fails a check, which is a
 * rule that compares its values, and which blocks or warns as the rule says; asset_rule: the assets do not meet a rule
 * of the channel; alt_text: an image lacks alt text; asset: required assets are missing, expired or
 * expire soon; rejected: the channel refused the record; archived_component: a bundle
 * or kit holds an archived record; category: the channel requires a category and the record has none.
 */
export const READINESS_ISSUE_CODES = [
  'required',
  'fallback',
  'invalid',
  'rule_warning',
  'check',
  'asset_rule',
  'alt_text',
  'asset',
  'rejected',
  'archived_component',
  'category'
] as const;
export const readinessIssueCodeSchema = z.enum(READINESS_ISSUE_CODES);
export type ReadinessIssueCode = z.infer<typeof readinessIssueCodeSchema>;

export const rejectionSchema = z.object({
  id: z.string(),
  channel: z.string(),
  entity_id: z.string(),
  locale: z.string().describe("'' when it is not about one locale"),
  field: z.string().nullable().describe('The field as the channel names it; null for the record'),
  code: z.string().nullable().describe("The channel's own code for the rejection"),
  reason: z.string(),
  created_at: z.string()
});
export type Rejection = z.infer<typeof rejectionSchema>;

export const ASSET_REQUIREMENT_STATUSES = ['missing', 'expired', 'expiring'] as const;
export const assetRequirementStatusSchema = z.enum(ASSET_REQUIREMENT_STATUSES);
export type AssetRequirementStatus = z.infer<typeof assetRequirementStatusSchema>;

export const readinessIssueSchema = z.object({
  severity: z.enum(['blocking', 'warning']).describe('A blocking issue keeps the record back'),
  code: readinessIssueCodeSchema,
  attribute_id: z
    .string()
    .nullable()
    .describe(
      'The attribute it is about; for a rejection, the one mapped to its field; for check, the first that is not as required, if any'
    ),
  locale: z.string().nullable().describe('Null when it applies to every locale of the channel'),
  fallback_locale: z.string().nullable().describe('For fallback: the locale the value comes from'),
  entity_ids: z
    .array(z.string())
    .describe('The records the channel is sent that have the issue, at its syndication level'),
  message: z
    .string()
    .nullable()
    .describe('What is wrong, for invalid, rule_warning, check, asset_rule and rejected'),
  // Issues of publications are stored, also from before there were checks
  rule_id: z.string().nullable().default(null).describe('For check: the rule'),
  rule_name: z.string().nullable().default(null).describe('For check: the name of the rule'),
  asset_link_id: z.string().nullable().describe('For alt_text: the image link'),
  asset_rule_id: z.string().nullable().describe('For asset_rule: the rule of the channel'),
  asset_role: z.string().nullable().describe('For asset: the asset role that is required'),
  asset_kind: assetKindSchema
    .nullable()
    .describe('For asset: the kind that is required in the role'),
  asset_status: assetRequirementStatusSchema
    .nullable()
    .describe('For asset: missing, expired (blocking) or expiring within 30 days (warning)'),
  asset_expires: z
    .string()
    .nullable()
    .describe(
      'For asset, when expired or expiring: the day, YYYY-MM-DD, after which too few are left'
    ),
  asset_required: z.number().int().nullable().describe('For asset: how many are needed'),
  asset_found: z
    .number()
    .int()
    .nullable()
    .describe('For asset: how many the channel can be sent now'),
  rejection: rejectionSchema.nullable(),
  component_id: z
    .string()
    .nullable()
    .describe('For archived_component: the archived record the bundle or kit holds'),
  component_title: z
    .string()
    .nullable()
    .describe('For archived_component: its title; null when it has none or cannot be read')
});
export type ReadinessIssue = z.infer<typeof readinessIssueSchema>;

export const channelReadinessSchema = z.object({
  channel: z.string(),
  included: z
    .boolean()
    .describe('False when the record is not in the catalog of the channel, which never sends it'),
  status: readinessStatusSchema,
  level: z.number().int().describe('The variant level the channel is sent at'),
  locales: z.array(z.object({ locale: z.string(), status: readinessStatusSchema })),
  variants: z
    .array(z.object({ entity_id: z.string(), status: readinessStatusSchema }))
    .describe('The records the channel is sent: the variants at its level, or the record itself'),
  issues: z.array(readinessIssueSchema).describe('Blocking issues first'),
  passed: z
    .number()
    .int()
    .describe('Required values, categories, alt texts and asset rules that are met')
});
export type ChannelReadiness = z.infer<typeof channelReadinessSchema>;

const entityParams = z.object({ workspace: z.string(), id: z.string() });
const rejectionInput = z
  .object({
    entity_id: z.string().optional(),
    identifier: z
      .object({ system: z.string(), id: z.string() })
      .optional()
      .describe('Finds the record by an external identifier instead of entity_id'),
    locale: z.string().max(35).default(''),
    field: z.string().trim().min(1).max(200).nullable().default(null),
    code: z.string().trim().min(1).max(100).nullable().default(null),
    reason: z.string().trim().min(1).max(1000)
  })
  .refine(
    rejection => (rejection.entity_id === undefined) !== (rejection.identifier === undefined),
    {
      message: 'Give either entity_id or identifier'
    }
  );

/**
 * Whether a record is ready for each channel, and what each channel was refused. Rejections are
 * reported by the channel or a connector and block the record until replaced or dismissed.
 */
export const readinessContract = {
  readiness: {
    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/readiness',
        description:
          'For each channel: what blocks the record or warns about it, per locale and per record the channel is sent at its syndication level, the record and the variants below it. Covers required values (with locale fallbacks), rules on values, checks, alt text, rules on assets, required assets, and rejections the channel reported. Only values the caller can read are reported'
      })
      .input(entityParams)
      .output(z.object({ channels: z.array(channelReadinessSchema) })),
    preview: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/readiness/preview',
        description:
          'What the channel is sent of one record at its syndication level, as the channel export holds it. The variant is the record or one in its tree at that level'
      })
      .input(
        entityParams.extend({
          channel: z.string(),
          locale: z.string().default(''),
          variant: z.string().optional().describe('Defaults to the record')
        })
      )
      .output(z.object({ entity_id: z.string(), values: z.record(z.string(), z.unknown()) })),
    dismiss: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/rejections/{rejection}',
        description: 'Dismisses a rejection of the record or a variant in its tree'
      })
      .input(entityParams.extend({ rejection: z.string() }))
      .output(z.object({ ok: z.boolean() }))
  },
  rejections: {
    report: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/rejections',
        description:
          'Records what the channel refused, such as the response of a feed. With replace, the open rejections of the channel for the records named are removed first, so a full response can be sent again as it is'
      })
      .input(
        z.object({
          workspace: z.string(),
          channel: z.string(),
          rejections: z.array(rejectionInput).max(1000),
          replace: z.boolean().default(false)
        })
      )
      .output(z.object({ created: z.number().int(), cleared: z.number().int() })),
    list: oc
      .meta(access({ capability: 'data.view', entity: ['entity_id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/rejections',
        description: 'The open rejections of the channel for a record, oldest first'
      })
      .input(z.object({ workspace: z.string(), channel: z.string(), entity_id: z.string() }))
      .output(z.array(rejectionSchema))
  }
};

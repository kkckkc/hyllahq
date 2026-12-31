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

export const readinessSeveritySchema = z.enum(['blocking', 'warning']);
export type ReadinessSeverity = z.infer<typeof readinessSeveritySchema>;

export const readinessIssueSchema = z.object({
  severity: readinessSeveritySchema.describe('A blocking issue keeps the record back'),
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
  included: z.boolean().describe('False when the channel never sends the record'),
  left_out_by: z
    .enum(['catalog', 'conditions'])
    .nullable()
    .describe(
      'Why the channel does not send the record: it is not in the catalog of the channel, or its ' +
        'product does not meet the conditions of the channel. Null when it is included'
    ),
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

export const targetMatchSchema = z.object({
  channel: z.string(),
  id: z.string(),
  name: z.string(),
  matched: z
    .boolean()
    .nullable()
    .describe('Whether its criteria let the product through; null when they cannot be used')
});
export type TargetMatch = z.infer<typeof targetMatchSchema>;

/** Above this many lines the issues of a channel are exported by a job. */
export const CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT = 5_000;

export const CHANNEL_ISSUES_EXPORT_JOB_TYPE = 'channel-issues.export';

export const channelIssuesFilterSchema = z.object({
  severity: readinessSeveritySchema.optional(),
  code: readinessIssueCodeSchema.optional().describe('The kind of issue'),
  attribute_id: z.string().min(1).optional().describe('Issues about the attribute'),
  locale: z
    .string()
    .min(1)
    .optional()
    .describe('Issues in the locale, and those that apply to every locale')
});
export type ChannelIssuesFilter = z.infer<typeof channelIssuesFilterSchema>;

const issueRecordSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  identifier: z.string().nullable().describe('Its primary identifier, when it has one of its own')
});

export const channelIssueSchema = z.object({
  issue: readinessIssueSchema,
  product: issueRecordSchema.extend({
    entity_type_id: z.string(),
    family_id: z.string().nullable()
  }),
  records: z
    .array(issueRecordSchema)
    .describe('The first three of the records in entity_ids, to name them'),
  asset_name: z.string().nullable().describe('For alt_text: the name of the image'),
  can_edit: z.boolean().describe('Whether the caller may edit the product')
});
export type ChannelIssue = z.infer<typeof channelIssueSchema>;

export const channelIssuesSchema = z.object({
  items: z.array(channelIssueSchema).describe('Blocking issues first'),
  total: z.number().int(),
  counts: z.object({
    blocking: z.number().int(),
    warning: z.number().int(),
    codes: z
      .array(z.object({ code: readinessIssueCodeSchema, count: z.number().int() }))
      .describe('The kinds there are, whichever kind is asked for')
  }),
  lines: z.number().int().describe('Lines an export has: total, with each record on its own'),
  pending: z
    .number()
    .int()
    .describe('Products of the workspace that changed and are still to be checked')
});
export type ChannelIssues = z.infer<typeof channelIssuesSchema>;

export const channelIssueGroupSchema = z.object({
  issue: readinessIssueSchema
    .omit({ entity_ids: true, rejection: true, asset_link_id: true, asset_expires: true })
    .describe('What the records have in common'),
  rejected_field: z.string().nullable().describe('For rejected: the field of the channel'),
  records: z.number().int().describe('How many records have it')
});
export type ChannelIssueGroup = z.infer<typeof channelIssueGroupSchema>;

export const channelIssueGroupsSchema = z.object({
  items: z
    .array(channelIssueGroupSchema)
    .describe('Blocking issues first, then those that most records have'),
  total: z.number().int().describe('How many different issues there are')
});
export type ChannelIssueGroups = z.infer<typeof channelIssueGroupsSchema>;

export const channelIssuesExportSchema = z.object({
  id: z.string(),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  done: z.number().int(),
  total: z.number().int().nullable(),
  file: z.object({ name: z.string(), size: z.number().int() }).nullable()
});
export type ChannelIssuesExport = z.infer<typeof channelIssuesExportSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });
const issuesInput = channelParams.extend(channelIssuesFilterSchema.shape);
const issuesRunParams = channelParams.extend({ id: z.string() });
const viewRecords = access({ capability: 'data.view' });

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
    targets: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/readiness/targets',
        description:
          'The delivery targets that are only sent products that match criteria, and whether they match the product of the record. That a product is ready is not looked at, nor whether the channel publishes it'
      })
      .input(entityParams)
      .output(z.object({ targets: z.array(targetMatchSchema) })),
    preview: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/readiness/preview',
        description:
          'What the channel is sent of one record at its syndication level, as the channel export holds it, but with attributes that the channel has not named by their id. The variant is the record or one in its tree at that level'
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
  },

  channelIssues: {
    list: oc
      .meta(viewRecords)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/issues',
        description:
          'What holds back the records of the channel or warns about them, as `readiness` gives it for one product at a time, with one entry for what several variants of a product share. Changes show shortly after they are made, once the job server has checked the product again. Only records and values the caller can read are reported'
      })
      .input(
        issuesInput.extend({
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(channelIssuesSchema),
    groups: oc
      .meta(viewRecords)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/issues/groups',
        description:
          'The same issues with one entry for what is wrong in the same way, whichever products have it: the kind, attribute and locale, and for some kinds the rule, asset role, component or message. Only records and values the caller can read are counted'
      })
      .input(
        issuesInput.extend({
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(channelIssueGroupsSchema),
    exportNow: oc
      .meta(viewRecords)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/issues/export',
        description: `The filtered issues as a CSV file, with a line for each record that has one. Refused above ${CHANNEL_ISSUES_DIRECT_EXPORT_LIMIT} lines; start an export job instead.`
      })
      .input(issuesInput)
      .output(z.file()),
    exports: {
      create: oc
        .meta(viewRecords)
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/channels/{channel}/issues/exports',
          description: 'Starts a job that writes the filtered issues to a CSV file'
        })
        .input(issuesInput)
        .output(channelIssuesExportSchema),
      get: oc
        .meta(viewRecords)
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/channels/{channel}/issues/exports/{id}',
          description: 'An export job you started'
        })
        .input(issuesRunParams)
        .output(channelIssuesExportSchema),
      download: oc
        .meta(viewRecords)
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/channels/{channel}/issues/exports/{id}/file',
          description: 'The file of a finished export you started'
        })
        .input(issuesRunParams)
        .output(z.file())
    }
  }
};

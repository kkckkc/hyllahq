import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { contentKindSchema } from './channelsContract';
import { bulkSelectionSchema } from './bulkActionsContract';
import { transferRunSchema } from './transfersContract';
import { scopeSchema } from './valuesContract';

export const AI_MODEL_PROVIDERS = ['openai', 'openrouter'] as const;
export const aiModelProviderSchema = z.enum(AI_MODEL_PROVIDERS);
export type AiModelProvider = z.infer<typeof aiModelProviderSchema>;

/** The provider that comes with HyllaHQ; plugin providers have a dot in their code. */
export const BUILT_IN_AI_PROVIDER = 'llm';

/** The attribute types the built-in provider can write. */
export const AI_ATTRIBUTE_TYPES = [
  'text',
  'rich_text',
  'number',
  'boolean',
  'select',
  'multi_select',
  'measurement'
] as const;

/** The most proposals one review call takes. */
export const AI_REVIEW_MAX = 100;

/** The most records a workspace can have the model check for anomalies in one scan. */
export const AI_ANOMALY_CHECK_MAX_RECORDS = 2000;
export const AI_ANOMALY_CHECK_DEFAULT_RECORDS = 200;

export const AI_PROPOSAL_STATUSES = ['proposed', 'accepted', 'rejected', 'replaced'] as const;
export const aiProposalStatusSchema = z.enum(AI_PROPOSAL_STATUSES);
export type AiProposalStatus = z.infer<typeof aiProposalStatusSchema>;

export const aiConfigSchema = z.object({
  enabled: z.boolean(),
  provider: aiModelProviderSchema,
  has_api_key: z.boolean().describe('Whether the workspace has a key of its own; it is never sent'),
  base_url: z.string().nullable(),
  model: z.string().nullable(),
  temperature: z.number().nullable(),
  system_prompt: z.string().nullable(),
  anomaly_check: z
    .boolean()
    .describe('Whether scans for anomalies also have the model look for contradicting values'),
  anomaly_check_max_records: z.number().int().describe('The most records one scan gives the model'),
  can_store_keys: z.boolean().describe('Whether the installation can store workspace keys'),
  installation_providers: z
    .array(aiModelProviderSchema)
    .describe('The providers the installation has a key for, used when the workspace has none'),
  available: z.boolean().describe('Whether the built-in provider can be used with these settings')
});
export type AiConfig = z.infer<typeof aiConfigSchema>;

export const aiConfigInputSchema = z.object({
  enabled: z.boolean(),
  provider: aiModelProviderSchema,
  api_key: z
    .string()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Left out keeps the stored key, null removes it'),
  base_url: z
    .string()
    .max(500)
    .nullable()
    .describe('An OpenAI-compatible endpoint; only for openai, and needs a workspace key'),
  model: z.string().min(1).max(200).nullable(),
  temperature: z.number().min(0).max(2).nullable(),
  system_prompt: z.string().max(4000).nullable(),
  anomaly_check: z.boolean().optional().describe('Left out keeps the stored setting'),
  anomaly_check_max_records: z
    .number()
    .int()
    .min(1)
    .max(AI_ANOMALY_CHECK_MAX_RECORDS)
    .optional()
    .describe('Left out keeps the stored setting')
});
export type AiConfigInput = z.infer<typeof aiConfigInputSchema>;

export const aiProviderSchema = z.object({
  code: z.string(),
  label: z.string(),
  types: z
    .array(z.string())
    .nullable()
    .describe('The attribute types it can write; null when it does not say'),
  classifies: z.boolean().describe('Whether it can propose categories and families'),
  extracts: z.boolean().describe('Whether it can read files: values of records and tags of images'),
  describes: z.boolean().describe('Whether it can write alt text for images'),
  models: z.boolean().describe('Whether it can propose a data model from a sample file')
});
export type AiProviderInfo = z.infer<typeof aiProviderSchema>;

export const aiProposalSourceSchema = z.object({
  asset_id: z.string().describe('The asset the value was read from, which may have been deleted'),
  name: z.string().describe('The name the asset had when it was read'),
  evidence: z.string().nullable().describe('What in the file says so')
});
export type AiProposalSource = z.infer<typeof aiProposalSourceSchema>;

export const aiProposalSchema = z.object({
  id: z.string(),
  entity: z.object({ id: z.string(), entity_type_id: z.string(), title: z.string() }),
  attribute: z.object({ id: z.string(), code: z.string(), label: z.string(), type: z.string() }),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema,
  provider: z.string(),
  model: z.string(),
  value: z.unknown(),
  input: z.unknown().describe('What the model was given: the request and, for a model, the prompt'),
  source: aiProposalSourceSchema.nullable().describe('The file of a value extracted from one'),
  status: aiProposalStatusSchema,
  current_value: z.unknown().describe('What the record shows the caller now; null for nothing'),
  stale: z.boolean().describe('The record shows something else than when the value was proposed'),
  can_review: z.boolean().describe('Whether the caller may accept or reject it'),
  must_propose: z
    .boolean()
    .describe('The change policy has the caller propose the value, so accepting submits it'),
  requested_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  created_at: z.string(),
  decided_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  decided_at: z.string().nullable()
});
export type AiProposal = z.infer<typeof aiProposalSchema>;

export const aiReviewResultSchema = z.object({
  id: z.string(),
  status: z
    .enum(['accepted', 'proposed', 'rejected', 'failed'])
    .describe('proposed: accepted by the caller and submitted for approval by the change policy'),
  stale: z
    .boolean()
    .describe('Failed only because the value changed; `overwrite_stale` accepts it'),
  error: z.string().nullable(),
  change_request_id: z
    .string()
    .nullable()
    .optional()
    .describe('The change request of a proposed value')
});

/** What a classification proposes: a category to add the record to, or a family for it. */
export const AI_CLASSIFICATION_KINDS = ['category', 'family'] as const;
export const aiClassificationKindSchema = z.enum(AI_CLASSIFICATION_KINDS);
export type AiClassificationKind = z.infer<typeof aiClassificationKindSchema>;

/** The job type of classifying many records; followed on the Jobs page as a bulk action. */
export const AI_CLASSIFY_JOB_TYPE = 'bulk.ai_classify';

/** The most categories one classification proposes. */
export const AI_CLASSIFY_MAX_CATEGORIES = 3;

/** How sure a provider is, from its score from 0 to 1. */
export const AI_CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;
export type AiConfidenceLevel = (typeof AI_CONFIDENCE_LEVELS)[number];
/** The lowest score of each level. */
export const AI_CONFIDENCE_THRESHOLDS: Record<AiConfidenceLevel, number> = {
  low: 0,
  medium: 0.5,
  high: 0.8
};

export const confidenceLevel = (score: number): AiConfidenceLevel =>
  score >= AI_CONFIDENCE_THRESHOLDS.high
    ? 'high'
    : score >= AI_CONFIDENCE_THRESHOLDS.medium
      ? 'medium'
      : 'low';

const classificationTargetSchema = z.object({
  id: z.string(),
  code: z.string(),
  label: z.string(),
  path: z
    .array(z.string())
    .describe(
      'For a category: the labels from the root of its tree down to it; for a family: its label'
    )
});

export const aiClassificationSchema = z.object({
  id: z.string(),
  entity: z.object({ id: z.string(), entity_type_id: z.string(), title: z.string() }),
  kind: aiClassificationKindSchema,
  tree: z
    .object({ code: z.string(), label: z.string() })
    .nullable()
    .describe('The tree of a proposed category; null for a family'),
  target: classificationTargetSchema.describe('The proposed category or family'),
  current: z
    .object({
      family: z.object({ id: z.string(), label: z.string() }).nullable(),
      in_category: z.boolean()
    })
    .describe(
      'What the record has now: its family when a family is proposed, and whether it is in the proposed category'
    ),
  confidence: z.number().min(0).max(1).describe('How sure the provider is, from 0 to 1'),
  confidence_level: z.enum(AI_CONFIDENCE_LEVELS),
  reason: z.string().nullable().describe('Why the provider proposes it'),
  provider: z.string(),
  model: z.string(),
  input: z.unknown().describe('What the model was given: the request and, for a model, the prompt'),
  status: aiProposalStatusSchema,
  stale: z.boolean().describe('The family has changed since it was proposed'),
  can_review: z.boolean().describe('Whether the caller may accept or reject it'),
  requested_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  created_at: z.string(),
  decided_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  decided_at: z.string().nullable()
});
export type AiClassification = z.infer<typeof aiClassificationSchema>;

const classifyOptions = {
  kinds: z
    .array(aiClassificationKindSchema)
    .min(1)
    .default(['category', 'family'])
    .describe('What to propose'),
  tree: z
    .string()
    .optional()
    .describe('The category tree to choose categories from; defaults to the master taxonomy'),
  provider: z.string().optional().describe('Defaults to the first that can classify'),
  instructions: z.string().max(2000).nullable().default(null)
};

export const AI_GENERATE_CONTENT_JOB_TYPE = 'bulk.ai_generate_content';
export const generateContentOptionsSchema = z.object({
  channel: z.string().min(1),
  locale: z.string().min(1),
  kinds: z.array(contentKindSchema).min(1).max(3),
  instructions: z.string().max(2000).nullable().default(null),
  missing_only: z.boolean().default(true),
  fill: z
    .object({
      keep_fallbacks: z
        .boolean()
        .default(false)
        .describe(
          'Whether a value shown through a fallback or from a parent counts as a value, instead of only one set for the channel and locale'
        )
    })
    .nullable()
    .default(null)
    .describe(
      'Only fills empty values, whatever missing_only says, and leaves out those with an open AI suggestion. Refused when nothing is empty'
    )
});
export type GenerateContentOptions = z.infer<typeof generateContentOptionsSchema>;

/** The most values one sample of generated content holds. */
export const AI_CONTENT_SAMPLE_SIZE = 3;

const contentFillShape = {
  selection: bulkSelectionSchema,
  channel: z.string().min(1),
  locale: z.string().min(1),
  keep_fallbacks: z.boolean().default(false).describe('As in the fill option of generating content')
};

export const contentCountSchema = z.object({
  kind: contentKindSchema,
  attribute_id: z.string(),
  empty: z.number().int().describe('Values that filling generates'),
  awaiting_review: z.number().int().describe('Empty values with an open AI suggestion'),
  unavailable: z
    .number()
    .int()
    .describe('Records that do not take the value, or where the caller may not change it')
});
export type ContentCount = z.infer<typeof contentCountSchema>;

export const contentSampleSchema = z.object({
  entity_id: z.string(),
  title: z.string(),
  kind: contentKindSchema,
  attribute_id: z.string(),
  before: z.unknown().describe('What is shown through a fallback; null for nothing'),
  value: z.unknown().describe('The generated value; null when it failed'),
  error: z.string().nullable()
});
export type ContentSample = z.infer<typeof contentSampleSchema>;

/** The job types of reading files; followed on the Jobs page as bulk actions. */
export const AI_EXTRACT_JOB_TYPE = 'bulk.ai_extract';
export const AI_TAG_JOB_TYPE = 'bulk.ai_tag_assets';

/** The most files of a record that are read in one extraction. */
export const AI_EXTRACT_MAX_FILES = 5;

/** The most assets one tagging job takes. */
export const AI_TAG_MAX_ASSETS = 1000;

const extractOptions = {
  locale: z
    .string()
    .optional()
    .describe(
      'The locale localizable values are written at, and whose language version of a document is read; defaults to the main locale'
    ),
  attribute_ids: z
    .array(z.string())
    .min(1)
    .optional()
    .describe('Only these attributes; every one the record has when left out'),
  missing_only: z.boolean().default(true).describe('Only attributes without a value'),
  instructions: z.string().max(2000).nullable().default(null)
};

/** What came of reading one file of a record. */
export const AI_FILE_STATUSES = [
  'read',
  'no_text',
  'unsupported',
  'too_large',
  'failed',
  'pdf_failed'
] as const;
export const aiFileResultSchema = z.object({
  asset_id: z.string(),
  name: z.string(),
  status: z.enum(AI_FILE_STATUSES),
  error: z.string().nullable()
});
export type AiFileResult = z.infer<typeof aiFileResultSchema>;

export const aiTagProposalSchema = z.object({
  id: z.string(),
  asset: z.object({ id: z.string(), name: z.string(), has_thumbnail: z.boolean() }),
  tag: z.string(),
  provider: z.string(),
  model: z.string(),
  input: z.unknown().describe('What the model was given'),
  status: aiProposalStatusSchema,
  can_review: z.boolean().describe('Whether the caller may accept or reject it'),
  requested_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  created_at: z.string(),
  decided_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  decided_at: z.string().nullable()
});
export type AiTagProposal = z.infer<typeof aiTagProposalSchema>;

export const aiAltProposalSchema = z.object({
  id: z.string(),
  link: z.string().describe('The asset link of the record the alt text is proposed for'),
  locale: z.string(),
  text: z.string(),
  provider: z.string(),
  model: z.string(),
  input: z.unknown().describe('What the model was given'),
  status: aiProposalStatusSchema,
  can_review: z.boolean().describe('Whether the caller may accept or reject it'),
  requested_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  created_at: z.string()
});
export type AiAltProposal = z.infer<typeof aiAltProposalSchema>;

export const aiDefaultAltProposalSchema = aiAltProposalSchema.omit({ link: true }).extend({
  asset_id: z.string().describe('The image the default alt text is proposed for')
});
export type AiDefaultAltProposal = z.infer<typeof aiDefaultAltProposalSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const altLinkParams = workspaceParam.extend({
  id: z.string().describe('The record'),
  link: z.string(),
  locale: z.string()
});

const defaultAltParams = workspaceParam.extend({
  id: z.string().describe('The asset'),
  locale: z.string()
});

/** AI settings, and the values AI providers propose for people to review. */
/** Days a summary of the usage of external AI providers covers. */
export const AI_USAGE_DAYS = 30;

export const aiUsageTotalsSchema = z.object({
  provider: z.string().describe('`sandbox.` and the code of the installation'),
  operation: z.string(),
  calls: z.number().int(),
  input_tokens: z
    .number()
    .int()
    .describe('As the provider reported them; calls that reported none add nothing'),
  output_tokens: z.number().int(),
  cost: z
    .object({ amount: z.number(), currency: z.string() })
    .nullable()
    .describe('Null when no call reported a cost; one row per currency otherwise')
});

export const aiContract = {
  ai: {
    usage: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/ai/usage',
        description: `What calls of external AI providers used in the last ${AI_USAGE_DAYS} days, as the providers reported it`
      })
      .input(workspaceParam)
      .output(z.array(aiUsageTotalsSchema)),
    getConfig: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/ai/config' })
      .input(workspaceParam)
      .output(aiConfigSchema),
    updateConfig: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/ai/config' })
      .input(workspaceParam.extend(aiConfigInputSchema.shape))
      .output(aiConfigSchema),
    status: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/ai/status',
        description: 'The AI providers that can be asked for values in the workspace'
      })
      .input(workspaceParam)
      .output(z.object({ providers: z.array(aiProviderSchema) })),
    listProposals: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/ai/proposals',
        description: 'Proposed values the caller may read, newest first'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string().optional(),
          attribute_id: z.string().optional(),
          status: aiProposalStatusSchema.default('proposed'),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50)
        })
      )
      .output(z.object({ items: z.array(aiProposalSchema), next_cursor: z.string().nullable() })),
    reviewProposals: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/proposals/review',
        description: 'Accepts or rejects proposals, each on its own'
      })
      .input(
        workspaceParam.extend({
          ids: z.array(z.string()).min(1).max(AI_REVIEW_MAX),
          decision: z.enum(['accept', 'reject']),
          overwrite_stale: z.boolean().default(false)
        })
      )
      .output(z.object({ results: z.array(aiReviewResultSchema) })),
    generateContent: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/generate-content',
        description:
          'Generates channel content for the selected records in a background job, as proposals to review'
      })
      .input(
        workspaceParam.extend({
          selection: bulkSelectionSchema,
          ...generateContentOptionsSchema.shape
        })
      )
      .output(transferRunSchema),
    countContent: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/generate-content/count',
        description:
          'Counts the empty values of each content type configured for the channel in the selected records'
      })
      .input(workspaceParam.extend(contentFillShape))
      .output(z.object({ items: z.array(contentCountSchema) })),
    sampleContent: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/generate-content/sample',
        description:
          'Generates content for a few of the empty values of the selected records, without storing anything'
      })
      .input(
        workspaceParam.extend({
          ...contentFillShape,
          kinds: z.array(contentKindSchema).min(1).max(3),
          offset: z.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(contentSampleSchema),
          next_offset: z.number().int().describe('The offset that samples other records')
        })
      ),
    classify: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/ai/classify',
        description:
          'Asks a provider for categories and a family for a record, stored as proposals to review. Replaces the earlier open ones of the provider for the record, kind and tree'
      })
      .input(workspaceParam.extend({ id: z.string(), ...classifyOptions }))
      .output(z.object({ items: z.array(aiClassificationSchema) })),
    classifyMany: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/classify',
        description:
          'Classifies the selected records in a job, as the record endpoint does; variants are left out'
      })
      .input(workspaceParam.extend({ selection: bulkSelectionSchema, ...classifyOptions }))
      .output(transferRunSchema),
    listClassifications: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/ai/classifications',
        description: 'Proposed categories and families of records the caller may see, newest first'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string().optional(),
          kind: aiClassificationKindSchema.optional(),
          status: aiProposalStatusSchema.default('proposed'),
          min_confidence: z.coerce.number().min(0).max(1).optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50)
        })
      )
      .output(
        z.object({ items: z.array(aiClassificationSchema), next_cursor: z.string().nullable() })
      ),
    reviewClassifications: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/classifications/review',
        description:
          'Accepts or rejects proposed categories and families, each on its own. Accepting a category adds the record to it; accepting a family changes it'
      })
      .input(
        workspaceParam.extend({
          ids: z.array(z.string()).min(1).max(AI_REVIEW_MAX),
          decision: z.enum(['accept', 'reject']),
          overwrite_stale: z.boolean().default(false)
        })
      )
      .output(z.object({ results: z.array(aiReviewResultSchema) })),
    extract: oc
      .meta(access({ capability: 'data.edit', proposes: true, entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/ai/extract',
        description:
          'Reads the images and PDF documents of a record and stores the values found as proposals to review, each with its source file'
      })
      .input(workspaceParam.extend({ id: z.string(), ...extractOptions }))
      .output(z.object({ items: z.array(aiProposalSchema), files: z.array(aiFileResultSchema) })),
    extractMany: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/extract',
        description: 'Extracts values from the files of the selected records in a job'
      })
      .input(workspaceParam.extend({ selection: bulkSelectionSchema, ...extractOptions }))
      .output(transferRunSchema),
    suggestTags: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/{id}/ai/tags',
        description:
          'Asks for tags of an image, stored as proposals to review. Replaces the earlier open ones of the asset'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.object({ items: z.array(aiTagProposalSchema) })),
    suggestTagsMany: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/tags',
        description: 'Asks for tags of the images among the assets in a job'
      })
      .input(
        workspaceParam.extend({ asset_ids: z.array(z.string()).min(1).max(AI_TAG_MAX_ASSETS) })
      )
      .output(transferRunSchema),
    listTagProposals: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/ai/tag-proposals',
        description: 'Proposed tags of assets, newest first'
      })
      .input(
        workspaceParam.extend({
          asset_id: z.string().optional(),
          status: aiProposalStatusSchema.default('proposed'),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50)
        })
      )
      .output(
        z.object({ items: z.array(aiTagProposalSchema), next_cursor: z.string().nullable() })
      ),
    suggestAlt: oc
      .meta(access({ capability: 'data.edit', entity: ['id'], locale: 'locale' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/alt/{locale}/ai',
        description:
          'Asks for alt text of an image link of the record in a locale, stored as a proposal to review. Replaces the earlier open one of the link and locale'
      })
      .input(altLinkParams)
      .output(aiAltProposalSchema),
    listAltProposals: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/ai/alt-proposals',
        description:
          'The open alt text proposals of the image links the record has itself, in the locales the caller may see'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.object({ items: z.array(aiAltProposalSchema) })),
    reviewAltProposal: oc
      .meta(access({ capability: 'data.edit', entity: ['id'], locale: 'locale' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/alt/{locale}/ai/{proposal}',
        description:
          'Accepts or rejects a proposed alt text. Accepting sets the alt text of the link in the ' +
          'locale, or with `target` `asset` the default alt text of the image, for all its links'
      })
      .input(
        altLinkParams.extend({
          proposal: z.string(),
          decision: z.enum(['accept', 'reject']),
          target: z
            .enum(['link', 'asset'])
            .default('link')
            .describe('What an accepted text is set on; ignored when rejecting')
        })
      )
      .output(z.object({ ok: z.boolean() })),
    suggestDefaultAlt: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/{id}/alt/{locale}/ai',
        description:
          'Asks for the default alt text of an image in a locale, stored as a proposal to review. ' +
          'Replaces the earlier open one of the image and locale. A grant limited to locales may ' +
          'only ask for those'
      })
      .input(defaultAltParams)
      .output(aiDefaultAltProposalSchema),
    listDefaultAltProposals: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/assets/{id}/ai/alt-proposals',
        description:
          'The open proposals for the default alt text of an image, in the locales the caller may see'
      })
      .input(workspaceParam.extend({ id: z.string().describe('The asset') }))
      .output(z.object({ items: z.array(aiDefaultAltProposalSchema) })),
    reviewDefaultAltProposal: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/assets/{id}/alt/{locale}/ai/{proposal}',
        description:
          'Accepts or rejects a proposed default alt text. Accepting sets the default alt text of ' +
          'the image in the locale. A grant limited to locales may only review those'
      })
      .input(
        defaultAltParams.extend({
          proposal: z.string(),
          decision: z.enum(['accept', 'reject'])
        })
      )
      .output(z.object({ ok: z.boolean() })),
    reviewTagProposals: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/ai/tag-proposals/review',
        description:
          'Accepts or rejects proposed tags, each on its own. Accepting adds the tag to the asset'
      })
      .input(
        workspaceParam.extend({
          ids: z.array(z.string()).min(1).max(AI_REVIEW_MAX),
          decision: z.enum(['accept', 'reject'])
        })
      )
      .output(z.object({ results: z.array(aiReviewResultSchema) }))
  }
};

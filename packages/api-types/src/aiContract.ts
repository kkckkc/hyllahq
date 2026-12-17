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
  'multi_select'
] as const;

/** The most proposals one review call takes. */
export const AI_REVIEW_MAX = 100;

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
  system_prompt: z.string().max(4000).nullable()
});
export type AiConfigInput = z.infer<typeof aiConfigInputSchema>;

export const aiProviderSchema = z.object({
  code: z.string(),
  label: z.string(),
  types: z
    .array(z.string())
    .nullable()
    .describe('The attribute types it can write; null when it does not say'),
  classifies: z.boolean().describe('Whether it can propose categories and families')
});
export type AiProviderInfo = z.infer<typeof aiProviderSchema>;

export const aiProposalSchema = z.object({
  id: z.string(),
  entity: z.object({ id: z.string(), entity_type_id: z.string(), title: z.string() }),
  attribute: z.object({ id: z.string(), code: z.string(), label: z.string(), type: z.string() }),
  locale: scopeSchema,
  channel: scopeSchema,
  provider: z.string(),
  model: z.string(),
  value: z.unknown(),
  input: z.unknown().describe('What the model was given: the request and, for a model, the prompt'),
  status: aiProposalStatusSchema,
  current_value: z.unknown().describe('What the record shows the caller now; null for nothing'),
  stale: z.boolean().describe('The record shows something else than when the value was proposed'),
  can_review: z.boolean().describe('Whether the caller may accept or reject it'),
  requested_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  created_at: z.string(),
  decided_by: z.object({ id: z.string(), name: z.string() }).nullable(),
  decided_at: z.string().nullable()
});
export type AiProposal = z.infer<typeof aiProposalSchema>;

export const aiReviewResultSchema = z.object({
  id: z.string(),
  status: z.enum(['accepted', 'rejected', 'failed']),
  stale: z
    .boolean()
    .describe('Failed only because the value changed; `overwrite_stale` accepts it'),
  error: z.string().nullable()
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
  missing_only: z.boolean().default(true)
});
export type GenerateContentOptions = z.infer<typeof generateContentOptionsSchema>;

const workspaceParam = z.object({ workspace: z.string() });

/** AI settings, and the values AI providers propose for people to review. */
export const aiContract = {
  ai: {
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
      .meta(access({ capability: 'data.edit' }))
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
      .meta(access({ capability: 'data.edit' }))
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
      .output(z.object({ results: z.array(aiReviewResultSchema) }))
  }
};

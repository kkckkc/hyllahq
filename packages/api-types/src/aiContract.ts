import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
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
    .describe('The attribute types it can write; null when it does not say')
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
      .output(z.object({ results: z.array(aiReviewResultSchema) }))
  }
};

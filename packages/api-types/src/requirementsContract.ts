import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { assetKindSchema } from './assetsContract';
import { z } from 'zod';

export const requirementSchema = z.object({
  channel: z.string().describe('Channel code the requirement applies to'),
  attribute_id: z.string()
});

export const channelRequirementSchema = z.object({
  attribute_id: z.string(),
  entity_type_id: z.string(),
  family_id: z
    .string()
    .nullable()
    .describe('The family that requires it; null when the entity type does, for all its families')
});

const strictnessSchema = z.object({
  min_count: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .describe('How many different assets are needed; 1 for a role that holds one asset'),
  blocking: z
    .boolean()
    .describe('Whether an unmet requirement blocks readiness; false to count only towards quality')
});

export const assetRequirementSchema = z.object({
  channel: z.string().describe('Channel code the requirement applies to'),
  role_code: z.string().describe('The asset role, such as gallery or certificate'),
  kind: assetKindSchema.describe('The kind of asset needed in the role'),
  ...strictnessSchema.shape
});

const effectiveRequirementSchema = requirementSchema.extend({
  inherited: z
    .boolean()
    .describe('True when the entity type requires it, so the family cannot loosen it')
});

const effectiveAssetRequirementSchema = assetRequirementSchema.extend({
  inherited: strictnessSchema
    .nullable()
    .describe('What the entity type requires, which the family cannot loosen; null when nothing')
});

const effectiveFamilySchema = z.object({
  family_id: z.string(),
  group_ids: z
    .array(z.string())
    .describe(
      'The groups of the family in the order they are shown: the base groups, then its own, each once'
    ),
  attribute_ids: z
    .array(z.string())
    .describe('Attributes of the base groups and the family groups, de-duplicated'),
  requirements: z.array(effectiveRequirementSchema),
  asset_requirements: z
    .array(effectiveAssetRequirementSchema)
    .describe('Assets a record of the family needs, by asset role and kind per channel')
});

const workspaceParam = z.object({ workspace: z.string() });

/** Anyone signed in can read; changes require an administrator. */
export const requirementsContract = {
  requirements: {
    listForChannel: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/requirements',
        description:
          'The attributes the channel requires, with the entity type or family where each is set'
      })
      .input(workspaceParam.extend({ channel: z.string() }))
      .output(z.array(channelRequirementSchema)),
    listForEntityType: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{id}/requirements'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(requirementSchema)),
    setForEntityType: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/requirements'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(requirementSchema)
        })
      )
      .output(z.array(requirementSchema)),
    listForFamily: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/families/{id}/requirements'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(requirementSchema)),
    setForFamily: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/families/{id}/requirements'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(requirementSchema)
        })
      )
      .output(z.array(requirementSchema)),
    listAssetsForEntityType: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{id}/asset-requirements',
        description:
          'The assets a record of the type needs for each channel, by asset role and kind. Those that are linked or inherited count when the channel can be sent them, so not when their rights have expired'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(assetRequirementSchema)),
    setAssetsForEntityType: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/asset-requirements'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(assetRequirementSchema)
        })
      )
      .output(z.array(assetRequirementSchema)),
    listAssetsForFamily: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/families/{id}/asset-requirements',
        description: 'The assets the family requires itself, not those of its entity type'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(assetRequirementSchema)),
    setAssetsForFamily: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/families/{id}/asset-requirements',
        description:
          'What the entity type already requires is inherited and not stored again; a family can ask for more assets or make a requirement blocking, but not loosen it'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(assetRequirementSchema)
        })
      )
      .output(z.array(assetRequirementSchema)),
    effective: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/families/{id}/effective'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(effectiveFamilySchema)
  }
};

export type ChannelRequirement = z.infer<typeof channelRequirementSchema>;
export type Requirement = z.infer<typeof requirementSchema>;
export type AssetRequirement = z.infer<typeof assetRequirementSchema>;
export type AssetRequirementStrictness = z.infer<typeof strictnessSchema>;
export type EffectiveAssetRequirement = z.infer<typeof effectiveAssetRequirementSchema>;
export type EffectiveRequirement = z.infer<typeof effectiveRequirementSchema>;
export type EffectiveFamily = z.infer<typeof effectiveFamilySchema>;

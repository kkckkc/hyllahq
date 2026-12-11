import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const requirementSchema = z.object({
  channel: z.string().describe('Channel code the requirement applies to'),
  attribute_id: z.string()
});

const effectiveRequirementSchema = requirementSchema.extend({
  inherited: z
    .boolean()
    .describe('True when the entity type requires it, so the family cannot loosen it')
});

const effectiveFamilySchema = z.object({
  family_id: z.string(),
  attribute_ids: z
    .array(z.string())
    .describe('Attributes of the base groups and the family groups, de-duplicated'),
  requirements: z.array(effectiveRequirementSchema)
});

const workspaceParam = z.object({ workspace: z.string() });

/** Anyone signed in can read; changes require an administrator. */
export const requirementsContract = {
  requirements: {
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

export type Requirement = z.infer<typeof requirementSchema>;
export type EffectiveRequirement = z.infer<typeof effectiveRequirementSchema>;
export type EffectiveFamily = z.infer<typeof effectiveFamilySchema>;

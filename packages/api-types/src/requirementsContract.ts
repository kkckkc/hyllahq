import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

export const requirementSchema = z.object({
  channel: z.string().describe('Channel code the requirement applies to'),
  attribute_id: z.string()
});

export const documentRequirementSchema = z.object({
  channel: z.string().describe('Channel code the requirement applies to'),
  role_code: z.string().describe('The asset role of the document, such as certificate')
});

const effectiveRequirementSchema = requirementSchema.extend({
  inherited: z
    .boolean()
    .describe('True when the entity type requires it, so the family cannot loosen it')
});

const effectiveDocumentRequirementSchema = documentRequirementSchema.extend({
  inherited: z
    .boolean()
    .describe('True when the entity type requires it, so the family cannot loosen it')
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
  document_requirements: z
    .array(effectiveDocumentRequirementSchema)
    .describe('Documents a record of the family needs, as an asset role per channel')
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
    listDocumentsForEntityType: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{id}/document-requirements',
        description:
          'The documents (an asset role per channel) a record of the type must have linked, valid and not expired, to be ready for the channel'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(documentRequirementSchema)),
    setDocumentsForEntityType: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/document-requirements'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(documentRequirementSchema)
        })
      )
      .output(z.array(documentRequirementSchema)),
    listDocumentsForFamily: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/families/{id}/document-requirements',
        description: 'The documents the family requires itself, not those of its entity type'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(documentRequirementSchema)),
    setDocumentsForFamily: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/families/{id}/document-requirements',
        description: 'What the entity type already requires is inherited and not stored again'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          requirements: z.array(documentRequirementSchema)
        })
      )
      .output(z.array(documentRequirementSchema)),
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
export type DocumentRequirement = z.infer<typeof documentRequirementSchema>;
export type EffectiveRequirement = z.infer<typeof effectiveRequirementSchema>;
export type EffectiveFamily = z.infer<typeof effectiveFamilySchema>;

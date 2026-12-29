import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { typeAssetRolesSchema } from './allowedAssetRoles';
import { entityTypeIconSchema } from './entityTypeIcons';
import { identifierTypeSchema, primaryIdentifierSchema } from './identifierTypes';
import { modelLabelsInputSchema, modelLabelsSchema } from './modelLabels';
import { criterionInputSchema } from './qualityContract';
import { assetRequirementSchema, requirementSchema } from './requirementsContract';
import { z } from 'zod';

const simpleCode = '[a-z][a-z0-9_]*';

/** A plain code, or `<plugin>.<code>` for types that come from a plugin. */
export const entityTypeCodeSchema = z
  .string()
  .max(130)
  .regex(
    new RegExp(`^(${simpleCode}\\.)?${simpleCode}$`),
    'Use lower case letters, digits and underscores, optionally prefixed by a plugin code and a dot'
  );

export const familyCodeSchema = z
  .string()
  .max(64)
  .regex(
    new RegExp(`^${simpleCode}$`),
    'Use lower case letters, digits and underscores, starting with a letter'
  );

const entityTypeSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  code: entityTypeCodeSchema,
  label: z.string(),
  labels: modelLabelsSchema,
  icon: entityTypeIconSchema.nullable().describe('Navigation icon; null uses the default icon'),
  plugin: z.string().nullable().describe('The plugin that owns the type; null for your own types'),
  base_group_ids: z
    .array(z.string())
    .describe('Groups every family of the type includes, in the order records show them'),
  hidden_attribute_ids: z
    .array(z.string())
    .describe(
      'Attributes that records of the type do not have, although they are in a group of the type ' +
        'or of one of its families'
    ),
  default_family_id: z.string(),
  asset_roles: typeAssetRolesSchema.describe(
    'The asset roles records of the type accept; an empty list accepts none'
  ),
  can_be_categorized: z
    .boolean()
    .describe(
      'Whether records of the type can be placed in categories; only such types are counted in the category trees'
    ),
  identifier_types: z
    .array(identifierTypeSchema)
    .describe('The external identifiers records of the type can have; no others are accepted'),
  primary_identifier: primaryIdentifierSchema
    .nullable()
    .describe('What is shown to identify records of the type; null shows their id'),
  title_attribute_id: z
    .string()
    .nullable()
    .describe(
      'The text attribute that names records of the type. Records without a value for it, and all ' +
        'records when it is null, are named by their first text value, key attributes first'
    ),
  warnings: z
    .array(z.string())
    .optional()
    .describe('Soft guards, such as using a group that is local to another family'),
  sort_order: z.number().int(),
  created_at: z.string(),
  updated_at: z.string()
});

const familySchema = z.object({
  id: z.string(),
  workspace: z.string(),
  entity_type_id: z.string(),
  code: familyCodeSchema,
  label: z.string(),
  labels: modelLabelsSchema,
  is_default: z.boolean(),
  group_ids: z
    .array(z.string())
    .describe('Groups added by the family, shown after the base groups in this order'),
  hidden_attribute_ids: z
    .array(z.string())
    .describe(
      'Attributes that records of the family do not have, although they are in one of its groups or ' +
        'the base groups. Those that the entity type hides are not listed'
    ),
  warnings: z
    .array(z.string())
    .optional()
    .describe('Soft guards, such as using a group that is local to another family'),
  sort_order: z.number().int(),
  created_at: z.string(),
  updated_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });
const label = z.string().min(1).max(200);
const identifierTypeParams = workspaceParam.extend({
  entity_type_id: z.string(),
  code: identifierTypeSchema.shape.code
});

const createTypeSchema = z.object({
  code: entityTypeCodeSchema,
  label,
  labels: modelLabelsInputSchema.optional(),
  icon: entityTypeIconSchema.nullable().optional(),
  base_group_ids: z
    .array(z.string())
    .default([])
    .describe('Groups every family of the type includes, in the order records show them'),
  asset_roles: typeAssetRolesSchema
    .default([])
    .describe(
      'The asset roles records of the type accept. A new type accepts none unless they are given'
    ),
  can_be_categorized: z.boolean().default(false),
  identifier_types: z.array(identifierTypeSchema).max(100).default([]),
  sort_order: z.number().int().optional()
});

const updateTypeSchema = z.object({
  label: label.optional(),
  labels: modelLabelsInputSchema.optional(),
  icon: entityTypeIconSchema.nullable().optional().describe('Use null to reset the icon'),
  base_group_ids: z
    .array(z.string())
    .optional()
    .describe('Groups every family of the type includes, in the order records show them'),
  asset_roles: typeAssetRolesSchema
    .optional()
    .describe(
      'Links in a role or kind that is no longer accepted are kept ' +
        'and listed by `disallowed-asset-links`. Documents required in a role that no longer ' +
        'takes them stop being required, which `warnings` tells'
    ),
  can_be_categorized: z
    .boolean()
    .optional()
    .describe('Cannot be switched off while records of the type are placed in categories'),
  sort_order: z.number().int().optional()
});

export const entityTypeDraftsContract = {
  entityTypeDrafts: {
    save: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entity-types/save-draft',
        description:
          'Creates or updates an entity type and its draft settings in one transaction. Identifier ' +
          'types and quality criteria change only through the supplied operations'
      })
      .input(
        workspaceParam.extend({
          target: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('create'), settings: createTypeSchema }),
            z.object({
              kind: z.literal('update'),
              id: z.string(),
              settings: updateTypeSchema.optional()
            })
          ]),
          requirements: z.array(requirementSchema).optional(),
          asset_requirements: z.array(assetRequirementSchema).optional(),
          hidden_attribute_ids: z.array(z.string()).optional(),
          title_attribute_id: z.string().nullable().optional(),
          primary_identifier: primaryIdentifierSchema.nullable().optional(),
          identifier_types: z
            .object({
              create: z.array(identifierTypeSchema),
              update: z.array(identifierTypeSchema),
              remove: z.array(identifierTypeSchema.shape.code)
            })
            .optional(),
          quality_criteria: z
            .object({
              create: z.array(criterionInputSchema),
              update: z.array(z.object({ id: z.string(), criterion: criterionInputSchema })),
              remove: z.array(z.string())
            })
            .optional()
        })
      )
      .output(entityTypeSchema)
  }
};

/** Anyone signed in can read; changes require an administrator. */
export const entityTypesContract = {
  entityTypes: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entity-types' })
      .input(workspaceParam)
      .output(z.array(entityTypeSchema)),
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{id}'
      })
      .input(idParams)
      .output(entityTypeSchema),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entity-types',
        successStatus: 201
      })
      .input(workspaceParam.extend(createTypeSchema.shape))
      .output(entityTypeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/entity-types/{id}'
      })
      .input(idParams.extend(updateTypeSchema.shape))
      .output(entityTypeSchema),
    setPrimaryIdentifier: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/primary-identifier',
        description: 'Chooses what identifies the records of the type'
      })
      .input(
        idParams.extend({
          primary_identifier: primaryIdentifierSchema
            .nullable()
            .describe('Use null to show the id of the records')
        })
      )
      .output(entityTypeSchema),
    setHiddenAttributes: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/hidden-attributes',
        description:
          'Replaces the attributes that records of the type do not have. Their stored values are ' +
          'kept as dormant values and return when the attribute is shown again. Refused for an ' +
          'attribute that is required by the type or one of its families, names or identifies its ' +
          'records, or is used in variant levels'
      })
      .input(
        idParams.extend({
          hidden_attribute_ids: z
            .array(z.string())
            .describe('Attributes in the base groups of the type, or that are hidden already')
        })
      )
      .output(entityTypeSchema),
    setTitleAttribute: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/title-attribute',
        description: 'Chooses the attribute that names the records of the type'
      })
      .input(
        idParams.extend({
          title_attribute_id: z
            .string()
            .nullable()
            .describe(
              'A text attribute that is not archived and applies to the whole type. Use null to ' +
                'name records by their first text value, key attributes first'
            )
        })
      )
      .output(entityTypeSchema)
  },
  identifierTypes: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/identifier-types'
      })
      .input(workspaceParam.extend({ entity_type_id: z.string() }))
      .output(
        z.array(
          identifierTypeSchema.extend({
            usage_count: z
              .number()
              .int()
              .describe('Records and variants of the type that have such an identifier')
          })
        )
      ),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/identifier-types',
        successStatus: 201
      })
      .input(workspaceParam.extend({ entity_type_id: z.string(), ...identifierTypeSchema.shape }))
      .output(identifierTypeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/identifier-types/{code}',
        description: 'A changed format is checked on identifiers added from then on'
      })
      .input(identifierTypeParams.extend(identifierTypeSchema.omit({ code: true }).partial().shape))
      .output(identifierTypeSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/identifier-types/{code}',
        description: 'Refused while a record of the entity type has such an identifier'
      })
      .input(identifierTypeParams)
      .output(z.object({ ok: z.boolean() }))
  },
  families: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/families'
      })
      .input(workspaceParam.extend({ entity_type_id: z.string() }))
      .output(z.array(familySchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/families',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string(),
          code: familyCodeSchema,
          label,
          labels: modelLabelsInputSchema.optional(),
          group_ids: z.array(z.string()).default([]),
          sort_order: z.number().int().optional()
        })
      )
      .output(familySchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/families/{id}' })
      .input(
        idParams.extend({
          label: label.optional(),
          labels: modelLabelsInputSchema.optional(),
          group_ids: z.array(z.string()).optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(familySchema),
    setHiddenAttributes: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/families/{id}/hidden-attributes',
        description:
          'Replaces the attributes that records of the family do not have. Their stored values are ' +
          'kept as dormant values and return when the attribute is shown again. Refused for an ' +
          'attribute that is required by the family or its entity type, names or identifies the ' +
          'records of the type, or is used in the variant levels of the family'
      })
      .input(
        idParams.extend({
          hidden_attribute_ids: z
            .array(z.string())
            .describe(
              'Attributes in the groups of the family or the base groups of its type, or that are ' +
                'hidden already'
            )
        })
      )
      .output(familySchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/families/{id}'
      })
      .input(idParams)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type EntityType = z.infer<typeof entityTypeSchema>;
export type Family = z.infer<typeof familySchema>;

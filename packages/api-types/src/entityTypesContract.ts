import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { typeAssetRolesSchema } from './allowedAssetRoles';
import { entityTypeIconSchema } from './entityTypeIcons';
import { identifierTypeSchema, primaryIdentifierSchema } from './identifierTypes';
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
  icon: entityTypeIconSchema.nullable().describe('Navigation icon; null uses the default icon'),
  plugin: z.string().nullable().describe('The plugin that owns the type; null for your own types'),
  base_group_ids: z.array(z.string()).describe('Groups every family of the type includes'),
  default_family_id: z.string(),
  asset_roles: typeAssetRolesSchema.describe(
    'The asset roles records of the type accept; null accepts every role, an empty list none'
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
  is_default: z.boolean(),
  group_ids: z.array(z.string()).describe('Groups added by the family, besides the base groups'),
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
      .input(
        workspaceParam.extend({
          code: entityTypeCodeSchema,
          label,
          icon: entityTypeIconSchema.nullable().optional(),
          base_group_ids: z.array(z.string()).default([]),
          asset_roles: typeAssetRolesSchema
            .default([])
            .describe(
              'The asset roles records of the type accept. A new type accepts none unless they are ' +
                'given; null accepts every role'
            ),
          can_be_categorized: z.boolean().default(false),
          identifier_types: z.array(identifierTypeSchema).max(100).default([]),
          sort_order: z.number().int().optional()
        })
      )
      .output(entityTypeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/entity-types/{id}'
      })
      .input(
        idParams.extend({
          label: label.optional(),
          icon: entityTypeIconSchema.nullable().optional().describe('Use null to reset the icon'),
          base_group_ids: z.array(z.string()).optional(),
          asset_roles: typeAssetRolesSchema
            .optional()
            .describe(
              'Links there already in a role or kind that is no longer accepted are kept, and ' +
                'listed by `disallowed-asset-links`. Documents required in a role that no longer ' +
                'takes them stop being required, which `warnings` tells'
            ),
          can_be_categorized: z
            .boolean()
            .optional()
            .describe('Cannot be switched off while records of the type are placed in categories'),
          sort_order: z.number().int().optional()
        })
      )
      .output(entityTypeSchema),
    setPrimaryIdentifier: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/primary-identifier',
        description:
          'Chooses what identifies the records of the type, also for the entity types of plugins'
      })
      .input(
        idParams.extend({
          primary_identifier: primaryIdentifierSchema
            .nullable()
            .describe('Use null to show the id of the records')
        })
      )
      .output(entityTypeSchema),
    setTitleAttribute: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entity-types/{id}/title-attribute',
        description:
          'Chooses the attribute that names the records of the type, also for the entity types of plugins'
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
        description: 'Also for the entity types of plugins',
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
          group_ids: z.array(z.string()).optional(),
          sort_order: z.number().int().optional()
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

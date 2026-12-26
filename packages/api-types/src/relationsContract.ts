import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { entitySchema } from './entitiesContract';

const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);

const fieldSchema = z.object({
  key: codeSchema,
  label,
  kind: z.enum(['integer', 'decimal', 'text', 'boolean']),
  required: z.boolean().default(false),
  min: z.number().optional().describe('The lowest allowed value; integer and decimal fields only')
});

const relationTypeSchema = z.object({
  workspace: z.string(),
  code: codeSchema,
  label: z.string(),
  source_label: z.string().describe('How the source end reads, e.g. "Accessories"'),
  target_label: z.string().describe('How the target end reads, e.g. "Accessory of"'),
  source_entity_types: z
    .array(codeSchema)
    .describe('Entity type codes allowed as source; empty means any'),
  target_entity_types: z
    .array(codeSchema)
    .describe('Entity type codes allowed as target; empty means any'),
  fields: z.array(fieldSchema).describe('Attributes each relation of the type carries'),
  unique_endpoint_pair: z
    .boolean()
    .describe('At most one relation of the type between the same source and target'),
  acyclic: z
    .boolean()
    .describe('The relations of the type cannot form a cycle, as in bundles and kits'),
  sort_order: z.number().int(),
  created_at: z.string()
});

const relationSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  type_code: codeSchema,
  source_id: z.string(),
  target_id: z.string(),
  data: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  sort_order: z.number().int(),
  created_at: z.string()
});

export const entityRelationSchema = z.object({
  relation: relationSchema,
  direction: z.enum(['outgoing', 'incoming']).describe('Seen from the entity that was asked for'),
  other_id: z.string().describe('The entity at the other end'),
  restricted: z
    .boolean()
    .describe('The user cannot see the entity at the other end, so only its id is given'),
  other: entitySchema.nullable().describe('The entity at the other end; null when restricted'),
  other_title: z
    .string()
    .describe('Display title of the entity at the other end; empty when restricted'),
  other_image: z
    .object({
      asset_id: z.string().describe('The asset whose thumbnail endpoint has the image'),
      updated_at: z.string().describe('Changes when the asset does, for caching the thumbnail')
    })
    .optional()
    .describe('The main image of the entity at the other end, when it has one with a thumbnail')
});

const workspaceParam = z.object({ workspace: z.string() });
const typeParams = workspaceParam.extend({ type: codeSchema });
const relationParams = workspaceParam.extend({
  id: z.string().describe('The relation')
});
const entityParams = workspaceParam.extend({
  id: z.string().describe('The entity')
});
const dataSchema = relationSchema.shape.data;
const ok = z.object({ ok: z.boolean() });

/** Anyone signed in can read; relation types need schema.edit, relations on records need data.edit. */
export const relationsContract = {
  relationTypes: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/relation-types' })
      .input(workspaceParam)
      .output(z.array(relationTypeSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/relation-types',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          source_label: label.optional(),
          target_label: label.optional(),
          source_entity_types: z.array(codeSchema).default([]),
          target_entity_types: z.array(codeSchema).default([]),
          fields: z.array(fieldSchema).default([]),
          unique_endpoint_pair: z.boolean().default(false),
          acyclic: z.boolean().default(false)
        })
      )
      .output(relationTypeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/relation-types/{type}',
        description:
          'Changes what is given. A change of the entity types, fields or rules that existing relations do not fit is refused, saying which; no relation is changed. A field is known by its key, so another key is another field'
      })
      .input(
        typeParams.extend({
          label: label.optional(),
          source_label: label.optional(),
          target_label: label.optional(),
          source_entity_types: z.array(codeSchema).optional(),
          target_entity_types: z.array(codeSchema).optional(),
          fields: z.array(fieldSchema).optional(),
          unique_endpoint_pair: z.boolean().optional(),
          acyclic: z.boolean().optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(relationTypeSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/relation-types/{type}',
        description: 'Only a type without relations can be deleted'
      })
      .input(typeParams)
      .output(ok)
  },
  relations: {
    listForEntity: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/relations',
        description: 'Outgoing and incoming relations, at any variant level'
      })
      .input(entityParams)
      .output(z.array(entityRelationSchema)),
    create: oc
      .meta(access({ capability: 'data.edit', entity: ['source_id', 'target_id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/relations',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          type_code: codeSchema,
          source_id: z.string(),
          target_id: z.string(),
          data: dataSchema.default({}),
          sort_order: z.number().int().default(0)
        })
      )
      .output(relationSchema),
    update: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/relations/{id}'
      })
      .input(
        relationParams.extend({
          data: dataSchema.optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(relationSchema),
    delete: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/relations/{id}'
      })
      .input(relationParams)
      .output(ok)
  }
};

export type RelationType = z.infer<typeof relationTypeSchema>;
export type RelationField = z.infer<typeof fieldSchema>;
export type Relation = z.infer<typeof relationSchema>;
export type EntityRelation = z.infer<typeof entityRelationSchema>;

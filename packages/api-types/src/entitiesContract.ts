import { oc } from '@orpc/contract';
import { z } from 'zod';

export const entityStatuses = ['draft', 'active', 'archived'] as const;
export const entityStatusSchema = z.enum(entityStatuses);

export type EntityStatus = z.infer<typeof entityStatusSchema>;

/** System fields only; attribute values are handled separately. */
export const entitySchema = z.object({
  id: z.string(),
  workspace: z.string(),
  entity_type_id: z.string(),
  family_id: z.string(),
  parent_id: z.string().nullable().describe('Set for variants'),
  variant_definition_id: z
    .string()
    .nullable()
    .describe('The variant definition of the tree; every entity of a tree has the same'),
  status: entityStatusSchema,
  created_at: z.string(),
  updated_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });

export const entitiesContract = {
  entities: {
    list: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities' })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string().optional(),
          family_id: z.string().optional(),
          parent_id: z.string().optional()
        })
      )
      .output(z.array(entitySchema)),
    get: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}' })
      .input(idParams)
      .output(entitySchema),
    create: oc
      .route({ method: 'POST', path: '/workspaces/{workspace}/entities', successStatus: 201 })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string(),
          family_id: z
            .string()
            .optional()
            .describe('Defaults to the default family of the type, or of the parent'),
          parent_id: z.string().nullable().default(null),
          variant_definition_id: z
            .string()
            .optional()
            .describe("For a root that will have variants; a variant takes its parent's"),
          axis_values: z
            .record(z.string(), z.unknown())
            .default({})
            .describe('Attribute id to value, for the axes of the level of a variant'),
          status: entityStatusSchema.default('draft')
        })
      )
      .output(entitySchema),
    update: oc
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/entities/{id}' })
      .input(
        idParams.extend({
          status: entityStatusSchema.optional(),
          family_id: z.string().optional()
        })
      )
      .output(entitySchema),
    move: oc
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/move',
        description:
          'Moves a variant, with everything below it, to another parent at the same level of the same tree'
      })
      .input(idParams.extend({ parent_id: z.string() }))
      .output(entitySchema)
  }
};

export type Entity = z.infer<typeof entitySchema>;

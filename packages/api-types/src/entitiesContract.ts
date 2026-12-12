import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { scopeSchema, unscoped } from './valuesContract';

export const entityStatuses = ['draft', 'active', 'archived'] as const;
export const entityStatusSchema = z.enum(entityStatuses);

export const splitList = (text: string) =>
  text
    .split(',')
    .map(part => part.trim())
    .filter(part => part !== '');

export type EntityStatus = z.infer<typeof entityStatusSchema>;

/** System fields only; attribute values are handled separately. */
export const entityTreeItemSchema = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  level: z.number().int().describe('0 for the root, 1 for its children, and so on'),
  status: entityStatusSchema,
  title: z.string().nullable().describe('The first text value, key attributes first'),
  axis_values: z
    .record(z.string(), z.unknown())
    .describe('The values of the axes of the level, by attribute id; empty for the root')
});

export const entityTreeSchema = z.object({
  root_id: z.string(),
  variant_definition_id: z.string().nullable(),
  items: z.array(entityTreeItemSchema)
});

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

export const entitySearchItemSchema = z.object({
  entity: entitySchema,
  family_label: z.string(),
  title: z
    .string()
    .describe('The first text value of the record, key attributes first; its id when it has none'),
  values: z
    .record(z.string(), z.string())
    .describe('Display text per key attribute id; attributes without a value are left out'),
  completeness: z
    .number()
    .int()
    .optional()
    .describe('Percentage for the requested completeness channel and locale')
});

/** What narrows a record list, besides the entity type. A saved view keeps these. */
export const entitySearchFilterShape = {
  q: z.string().optional().describe('Matches id, external identifiers and text values'),
  status: entityStatusSchema.optional(),
  family_id: z.string().optional(),
  catalog: z.string().optional().describe('Only records in this catalog'),
  outdated_locale: z
    .string()
    .optional()
    .describe('Only records with a translation into this locale that is outdated'),
  completeness_channel: z
    .string()
    .optional()
    .describe('The channel whose completeness filters and scores the records'),
  completeness_locale: z
    .string()
    .optional()
    .describe("With the channel: the locale, or '' for a channel without an enabled locale"),
  completeness_max: z.coerce
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe('Only records whose completeness is at most this percentage, so 99 is incomplete')
};

export const entitySearchFilterSchema = z.object(entitySearchFilterShape);
export type EntitySearchFilterInput = z.infer<typeof entitySearchFilterSchema>;

export const entityColumnSchema = z.object({
  attribute_id: z.string(),
  label: z.string()
});

export const initialValueSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value: z.unknown()
});

/** Sent with a rejected create: the message per value, keyed `attribute_id:locale:channel`. */
export type CreateFieldErrors = Record<string, string>;

const workspaceParam = z.object({ workspace: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });

export const entitiesContract = {
  entities: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities' })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string().optional(),
          family_id: z.string().optional(),
          parent_id: z.string().optional(),
          catalog: z.string().optional().describe('Only records in this catalog')
        })
      )
      .output(z.array(entitySchema)),
    search: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/search',
        description: 'Pages through the root records of one entity type'
      })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string(),
          ...entitySearchFilterShape,
          attribute_ids: z
            .string()
            .transform(splitList)
            .optional()
            .describe(
              'Comma separated attribute ids to return as columns, instead of the key attributes'
            ),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          columns: z
            .array(entityColumnSchema)
            .describe('The key attributes, or those asked for, in attribute order'),
          items: z.array(entitySearchItemSchema),
          total: z.number().int()
        })
      ),
    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}' })
      .input(idParams)
      .output(entitySchema),
    tree: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/tree',
        description:
          'The whole variant tree the record belongs to, root first, with the axis values of each variant. A record without variants returns just itself.'
      })
      .input(idParams)
      .output(entityTreeSchema),
    create: oc
      .meta(access({ capability: 'data.edit', entity: ['parent_id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities',
        successStatus: 201
      })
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
          status: entityStatusSchema.default('draft'),
          catalog_codes: z
            .array(z.string())
            .default([])
            .describe('Catalogs to add a root record to; not allowed for a variant'),
          values: z
            .array(initialValueSchema)
            .default([])
            .describe('Initial values; if any is rejected nothing is created')
        })
      )
      .output(entitySchema),
    update: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/entities/{id}' })
      .input(
        idParams.extend({
          status: entityStatusSchema.optional(),
          family_id: z.string().optional()
        })
      )
      .output(entitySchema),
    move: oc
      .meta(access({ capability: 'data.edit', entity: ['id', 'parent_id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/move',
        description:
          'Moves a variant, with everything below it, to another parent at the same level of the same tree'
      })
      .input(idParams.extend({ parent_id: z.string() }))
      .output(entitySchema),
    delete: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}',
        description:
          'Deletes a record with its values, identifiers, category and catalog links and relations; refused with 409 while it has variants'
      })
      .input(idParams)
      .output(z.object({ ok: z.literal(true) }))
  }
};

export type Entity = z.infer<typeof entitySchema>;
export type EntityTree = z.infer<typeof entityTreeSchema>;
export type EntityTreeItem = z.infer<typeof entityTreeItemSchema>;

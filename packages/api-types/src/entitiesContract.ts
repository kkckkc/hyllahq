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

/** The most attribute filters of one search, and the most values of one of them. */
export const MAX_ATTRIBUTE_FILTERS = 20;
export const MAX_FILTER_VALUES = 100;

/** Narrows to records by the values of one attribute. */
export const attributeFilterSchema = z
  .object({
    attribute_id: z.string(),
    values: z
      .array(z.string())
      .min(1)
      .max(MAX_FILTER_VALUES)
      .optional()
      .describe('Any of these: option codes, `true` or `false`, dates, ids or whole texts'),
    min: z.coerce
      .string()
      .optional()
      .describe('At least this: a number, a measurement in its base unit, or a date'),
    max: z.coerce.string().optional().describe('At most this, as `min`')
  })
  .refine(
    filter => filter.values !== undefined || filter.min !== undefined || filter.max !== undefined,
    { message: 'Give values, min or max' }
  );

export type AttributeFilter = z.infer<typeof attributeFilterSchema>;

/** The shortest free text search: the text index cannot answer anything shorter. */
export const MIN_SEARCH_LENGTH = 3;

/** Whether the text is long enough to search for. */
export const isSearchable = (q: string) => [...q].length >= MIN_SEARCH_LENGTH;

/** What narrows a record list, besides the entity type. A saved view keeps these. */
export const entitySearchFilterShape = {
  q: z
    .string()
    .refine(q => q === '' || isSearchable(q), {
      message: `Search for at least ${MIN_SEARCH_LENGTH} characters`
    })
    .optional()
    .describe(
      `Matches id, external identifiers and text values; at least ${MIN_SEARCH_LENGTH} characters`
    ),
  status: entityStatusSchema.optional(),
  family_id: z.string().optional(),
  catalog: z.string().optional().describe('Only records in this catalog'),
  category_id: z
    .string()
    .optional()
    .describe('Only records that, or whose variants, are in this category or one below it'),
  channel: z
    .string()
    .optional()
    .describe(
      "Only records in the channel's catalog, all of them when it has none; " +
        "`attribute_filters` then match the channel's values"
    ),
  locale: z
    .string()
    .optional()
    .describe('The locale `attribute_filters` match localised values in; any when left out'),
  attribute_filters: z
    .array(attributeFilterSchema)
    .max(MAX_ATTRIBUTE_FILTERS)
    .optional()
    .describe(
      'A record matches when it, or a variant below it, holds a matching value for every filter'
    ),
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

/** The facets every record type has; any other facet id is an attribute. */
export const BUILT_IN_FACETS = ['status', 'family', 'category'] as const;

export const facetValueSchema = z.object({
  value: z.string().describe('A status, family id, category id, option code, `true` or `false`'),
  count: z.number().int().describe('Records, counting a record with its variants once')
});

export type FacetValue = z.infer<typeof facetValueSchema>;

/** How much of a matched text the quick search returns. */
export const QUICK_SEARCH_TEXT_LENGTH = 200;

export const quickSearchItemSchema = z.object({
  id: z.string().describe('The record that matched: a root record or a variant'),
  root_id: z.string().describe('The root of its variant tree'),
  entity_type_id: z.string(),
  entity_type_label: z.string(),
  title: z.string().describe('The title of the root record; its id when it has none'),
  variant: z.boolean(),
  match: z
    .object({
      kind: z.enum(['value', 'identifier', 'id']),
      label: z.string().describe('The attribute label or the identifier system'),
      text: z.string().describe('The matched text, shortened around the match when long'),
      locale: z.string().optional().describe('For a match in a localised value')
    })
    .describe('The best match of the record')
});

export type QuickSearchItem = z.infer<typeof quickSearchItemSchema>;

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
    quickSearch: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/search',
        description:
          'Finds records of every type, variants included, by text values in any locale, ' +
          'external identifiers or exact id. Exact matches come first, then prefixes'
      })
      .input(
        workspaceParam.extend({
          q: z
            .string()
            .trim()
            .refine(isSearchable, {
              message: `Search for at least ${MIN_SEARCH_LENGTH} characters`
            })
            .describe(`At least ${MIN_SEARCH_LENGTH} characters`),
          limit: z.coerce.number().int().min(1).max(20).default(8)
        })
      )
      .output(
        z.object({
          items: z.array(quickSearchItemSchema),
          more: z.boolean().describe('Whether more records match than were returned')
        })
      ),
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
    facets: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/facets',
        description:
          'Counts the records of a search per value. Each facet is counted with every filter ' +
          'but its own, so that its other values stay choosable'
      })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string(),
          ...entitySearchFilterShape,
          facet_ids: z
            .string()
            .transform(splitList)
            .pipe(z.array(z.string()).max(MAX_ATTRIBUTE_FILTERS + BUILT_IN_FACETS.length))
            .describe(
              `Comma separated: ${BUILT_IN_FACETS.join(', ')}, and ids of select, multi select ` +
                'and yes/no attributes'
            )
        })
      )
      .output(
        z.object({
          facets: z
            .record(z.string(), z.array(facetValueSchema))
            .describe('By facet id; attributes the caller cannot read are left out')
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

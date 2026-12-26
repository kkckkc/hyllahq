import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import {
  entityStatusSchema,
  isSearchable,
  MAX_FILTER_VALUES,
  MIN_SEARCH_LENGTH,
  recordReadinessSchema
} from './recordBasics';
import { recordFilterQuerySchema } from './recordFilter';
import { listingStatusSchema, signalKindSchema } from './signalsContract';
import { scopeSchema, unscoped } from './valuesContract';

export const archiveReasons = ['discontinued', 'seasonal', 'replaced', 'duplicate'] as const;
export const archiveReasonSchema = z.enum(archiveReasons);
export type ArchiveReason = z.infer<typeof archiveReasonSchema>;

export const splitList = (text: string) =>
  text
    .split(',')
    .map(part => part.trim())
    .filter(part => part !== '');

/** System fields only; attribute values are handled separately. */
export const entityTreeItemSchema = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  level: z.number().int().describe('0 for the root, 1 for its children, and so on'),
  status: entityStatusSchema,
  title: z
    .string()
    .nullable()
    .describe('The title of the record, see `title_attribute_id` of its entity type'),
  axis_values: z
    .record(z.string(), z.unknown())
    .describe('The values of the axes of the level, by attribute id; empty for the root'),
  overrides: z
    .number()
    .int()
    .describe('How many attributes the record sets itself over a value set on a record above it'),
  unreviewed_overrides: z
    .number()
    .int()
    .describe('Those of `overrides` that nobody has confirmed as they are now')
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

export const identifierSchema = z
  .string()
  .optional()
  .describe(
    'The primary identifier the entity type defines, as the record itself has it; left out when it has none'
  );

export const entitySearchItemSchema = z.object({
  entity: entitySchema,
  family_label: z.string(),
  title: z.string().describe('The title of the record; its id when it has none'),
  identifier: identifierSchema,
  values: z
    .record(z.string(), z.string())
    .describe('Display text per key attribute id; attributes without a value are left out'),
  main_image: z
    .object({
      asset_id: z.string().describe('The asset whose thumbnail endpoint has the image'),
      updated_at: z.string().describe('Changes when the asset does, for caching the thumbnail')
    })
    .optional()
    .describe('The record’s own main image, when it has one with a thumbnail'),
  completeness: z
    .number()
    .int()
    .optional()
    .describe('Percentage for the requested completeness channel and locale'),
  signal: z
    .number()
    .optional()
    .describe(
      'The worst latest value of the requested numeric signal, of the record or a variant below it'
    )
});

/** The most attribute filters of one search. */
export const MAX_ATTRIBUTE_FILTERS = 20;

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

/**
 * What narrows a record list, besides the entity type, from before there were conditions.
 * Deprecated for `record_filter`, but for those in `listOptionKeys`.
 */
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
  family_ids: z
    .array(z.string())
    .min(1)
    .optional()
    .describe('Only records in any of these families'),
  catalog: z.string().optional().describe('Only records in this catalog'),
  category_ids: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      'Only records that, or whose variants, are in any of these categories or one below them'
    ),
  uncategorized_tree: z
    .string()
    .optional()
    .describe(
      'A category tree code: only records that, with their variants, are in no category of it'
    ),
  identifier_system: z
    .string()
    .optional()
    .describe('Only records that, or whose variants, have an external identifier in this system'),
  channel: z
    .string()
    .optional()
    .describe(
      "Only records in the channel's catalog, all of them when it has none; " +
        '`attribute_filters` then match the values it shows, those of its catalog included'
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
    .describe('Only records whose completeness is at most this percentage, so 99 is incomplete'),
  completeness_min: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Only records whose completeness is at least this percentage'),
  readiness: recordReadinessSchema
    .optional()
    .describe(
      'With `readiness_channel` and `readiness_locale`: only records in the channel that have no blocking issue there, or that have one. Kept by the job server, so it can be a moment behind'
    ),
  readiness_channel: z.string().optional().describe('The channel `readiness` is about'),
  readiness_locale: z
    .string()
    .optional()
    .describe("The locale `readiness` is about, or '' for a channel without an enabled locale"),
  signal_channel: z
    .string()
    .optional()
    .describe(
      'With `signal_kind`: filters and sorts by the latest signal of this channel, of the record or a variant below it'
    ),
  signal_kind: signalKindSchema.optional(),
  signal_locale: z
    .string()
    .optional()
    .describe("The signal's locale, '' for one about the whole channel; any when left out"),
  signal_statuses: z
    .array(listingStatusSchema)
    .min(1)
    .optional()
    .describe('For `listing_status`: any of these'),
  signal_min: z.coerce.number().optional().describe('At least this latest value'),
  signal_max: z.coerce.number().optional().describe('At most this latest value'),
  signal_sort: z
    .enum(['asc', 'desc'])
    .optional()
    .describe(
      'Orders the records by their worst latest signal value, the lowest or the highest first'
    )
};

/** The parameters that only say what a list shows and sorts by, beside any filter. */
export const listOptionKeys = [
  'locale',
  'completeness_channel',
  'completeness_locale',
  'signal_channel',
  'signal_kind',
  'signal_locale',
  'signal_sort'
] as const;

export const listOptionsSchema = z
  .object(entitySearchFilterShape)
  .pick({
    locale: true,
    completeness_channel: true,
    completeness_locale: true,
    signal_channel: true,
    signal_kind: true,
    signal_locale: true,
    signal_sort: true
  })
  .describe(
    'What a list shows and sorts by beside its filter: the locale of values and titles, what ' +
      'scores the records, and the signal shown'
  );
export type ListOptions = z.infer<typeof listOptionsSchema>;

/** The parameters of a search: a filter, or the deprecated ones that narrow. */
export const recordSearchShape = {
  ...entitySearchFilterShape,
  record_filter: recordFilterQuerySchema
};

/** For `refine`: that a search is not narrowed in both forms. */
export const isInOneForm = (search: object) => {
  const given = search as Record<string, unknown>;
  return (
    given['record_filter'] === undefined ||
    Object.keys(entitySearchFilterShape).every(
      key => given[key] === undefined || (listOptionKeys as readonly string[]).includes(key)
    )
  );
};
export const ONE_FORM_MESSAGE = 'Give either record_filter or the deprecated filters, not both';

/** Which archived records a list narrows to: those that may be deleted, or await delisting. */
export const archiveStateSchema = z.enum(['deletable', 'pending']);
export type ArchiveState = z.infer<typeof archiveStateSchema>;

const archiveStateShape = {
  archive_state: archiveStateSchema
    .optional()
    .describe('Only archived records that can be deleted, or are waiting to be delisted')
};

export const entitySearchFilterSchema = z.object(entitySearchFilterShape);
export type EntitySearchFilterInput = z.infer<typeof entitySearchFilterSchema>;

/** The facets every record type has; any other facet id is an attribute. */
export const BUILT_IN_FACETS = ['status', 'family', 'category'] as const;

export const facetValueSchema = z.object({
  value: z.string().describe('A status, family id, category id, option code, `true` or `false`'),
  count: z.number().int().describe('Records, counting a record with its variants once'),
  label: z
    .string()
    .optional()
    .describe('For a reference attribute: the title of the referenced record, when it has one')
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
  identifier: identifierSchema,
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
  catalog: scopeSchema.default(unscoped),
  channel: scopeSchema.default(unscoped),
  value: z.unknown()
});

/** Sent with a rejected create: the message per value, keyed `attribute_id:locale:catalog:channel`. */
export type CreateFieldErrors = Record<string, string>;

export const mergeSideSchema = z.enum(['survivor', 'merged']);
export type MergeSide = z.infer<typeof mergeSideSchema>;

export const mergeAssetSchema = z.object({ asset_id: z.string(), name: z.string() });

/** Something the two records disagree about, so that one side has to be picked. */
export const mergeChoiceSchema = z.object({
  key: z.string().describe('Names the choice in `choices` of the merge'),
  kind: z.enum(['value', 'asset']),
  entity_id: z.string().describe('The surviving record or variant, which the choice is about'),
  merged_entity_id: z.string().describe('The record or variant that goes away'),
  attribute_id: z.string().nullable().describe('Set for a value'),
  locale: z.string().describe('`*` for a value without a locale, and for assets'),
  catalog: z.string().describe('`*` for a value without a catalog, and for assets'),
  channel: z.string().describe('`*` for a value without a channel, and for assets'),
  role: z.string().nullable().describe('The asset role, set for an asset'),
  survivor_value: z.unknown().describe('The shown value, or the asset linked in the role'),
  merged_value: z.unknown()
});

export type MergeChoice = z.infer<typeof mergeChoiceSchema>;

export const mergePreviewSchema = z.object({
  revision: z
    .string()
    .describe('Pass to the merge, which refuses when the records have changed since'),
  choices: z.array(mergeChoiceSchema),
  summary: z.object({
    merged_variants: z.number().int().describe('Variants merged with one with the same axes'),
    moved_variants: z.number().int().describe('Variants moved under the surviving record'),
    values: z.number().int().describe('Values only the merged record has'),
    identifiers: z.number().int(),
    relations: z.number().int(),
    assets: z.number().int(),
    categories: z.number().int(),
    catalogs: z.number().int(),
    references: z.number().int().describe('Values of other records that point to it')
  }),
  dropped: z.array(z.string()).describe('What the merge leaves behind, in words'),
  warnings: z.array(z.string())
});

export type MergePreview = z.infer<typeof mergePreviewSchema>;

export const mergedFromSchema = z.object({
  id: z.string().describe('The old id that was asked for'),
  label: z.string().describe('The title the merged record had'),
  merged_by: z.string().nullable().describe('User id'),
  merged_by_name: z.string().nullable(),
  merged_at: z.string()
});

export type MergedFrom = z.infer<typeof mergedFromSchema>;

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
        workspaceParam
          .extend({
            entity_type_id: z.string(),
            ...recordSearchShape,
            ...archiveStateShape,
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
          .refine(isInOneForm, { message: ONE_FORM_MESSAGE })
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
        workspaceParam
          .extend({
            entity_type_id: z.string(),
            ...recordSearchShape,
            ...archiveStateShape,
            facet_ids: z
              .string()
              .transform(splitList)
              .pipe(z.array(z.string()).max(MAX_ATTRIBUTE_FILTERS + BUILT_IN_FACETS.length))
              .describe(
                `Comma separated: ${BUILT_IN_FACETS.join(', ')}, and ids of select, multi select, ` +
                  'yes/no and entity reference attributes'
              )
          })
          .refine(isInOneForm, { message: ONE_FORM_MESSAGE })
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
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}',
        description:
          'The id of a record that was merged away returns the surviving record, with `merged_from`'
      })
      .input(idParams)
      .output(
        entitySchema.extend({
          identifier: identifierSchema,
          merged_from: mergedFromSchema.optional()
        })
      ),
    tree: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/tree',
        description:
          'The visible records of the variant tree, root first, with the axis values of each variant. A record without variants returns just itself.'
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
            .describe(
              'Catalogs to explicitly include the new record in; variants otherwise inherit'
            ),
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
    mergePreview: oc
      .meta(access({ capability: 'data.edit', entity: ['id', 'into'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/merge-preview',
        description: 'What merging the record `id` into `into` would do; changes nothing'
      })
      .input(idParams.extend({ into: z.string().describe('The record that survives') }))
      .output(mergePreviewSchema),
    merge: oc
      .meta(access({ capability: 'data.edit', entity: ['id', 'into'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/merge',
        description:
          'Merges the duplicate `id` into the record `into`: variants, values, identifiers, ' +
          'relations, asset links, categories and catalogs move, variants with equal axis ' +
          'values are merged with each other, and `id` is deleted and leads to `into` from then ' +
          'on. Both records must be roots of the same entity type. The caller must be able to ' +
          'edit every affected record or the whole merge is refused.'
      })
      .input(
        idParams.extend({
          into: z.string().describe('The record that survives'),
          revision: z.string().describe('From the preview the choices were made against'),
          choices: z
            .record(z.string(), mergeSideSchema)
            .default({})
            .describe('Choice key to the side to keep; the survivor when left out')
        })
      )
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

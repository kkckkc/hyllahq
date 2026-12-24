import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

/** The channels whose category taxonomy can be imported. */
export const taxonomySourceSchema = z.enum(['google', 'amazon', 'etim', 'gpc']);
export type TaxonomySource = z.infer<typeof taxonomySourceSchema>;

export const taxonomyChangeKindSchema = z.enum([
  'split',
  'merged',
  'replaced',
  'removed',
  'renamed',
  'moved',
  'added'
]);
export type TaxonomyChangeKind = z.infer<typeof taxonomyChangeKindSchema>;

/** A category as it was when a version was imported. */
const taxonomyRefSchema = z.object({
  id: z.string(),
  external_id: z.string(),
  path: z.array(z.string())
});
export type TaxonomyRef = z.infer<typeof taxonomyRefSchema>;

const taxonomyChangeSchema = z.object({
  id: z.string(),
  kind: taxonomyChangeKindSchema.describe(
    'split and merged are inferred from names and places, so they are likely rather than certain, unless exact. replaced only comes from a change list.'
  ),
  exact: z.boolean().describe('Whether an uploaded change list states it'),
  before: z.array(taxonomyRefSchema),
  after: z.array(taxonomyRefSchema)
});
export type TaxonomyChange = z.infer<typeof taxonomyChangeSchema>;

/** A category, with where it sits. */
const categoryRefSchema = z.object({
  id: z.string(),
  tree_code: z.string(),
  external_id: z.string().nullable(),
  path: z.array(z.string()),
  retired: z.boolean()
});
export type CategoryRef = z.infer<typeof categoryRefSchema>;

const mappingSchema = z.object({
  source: categoryRefSchema,
  target: categoryRefSchema,
  updated_at: z.string()
});
export type CategoryMapping = z.infer<typeof mappingSchema>;

const channelMappingSchema = z.object({
  channel: z.string(),
  label: z.string(),
  requires_category: z.boolean(),
  held_back: z
    .number()
    .int()
    .describe(
      'The products in the category or below it that the channel holds back as they have no category, as far as the user may see; 0 when the channel requires none'
    ),
  classification: z
    .object({
      tree_code: z.string(),
      tree_label: z.string(),
      target: categoryRefSchema.nullable(),
      from: categoryRefSchema
        .nullable()
        .describe('The category above whose mapping is inherited; null for its own')
    })
    .nullable()
    .describe('The imported taxonomy the channel classifies by'),
  navigation: z
    .array(
      z.object({
        tree_code: z.string(),
        tree_label: z.string(),
        mappable: z
          .boolean()
          .describe(
            'Only a category of the master taxonomy is offered to be mapped to the places of a channel tree. False for any other category, for the tree the category is in itself, and for the master taxonomy, where records are placed directly'
          ),
        targets: z.array(categoryRefSchema),
        from: categoryRefSchema
          .nullable()
          .describe('The category above whose placements are inherited; null for its own')
      })
    )
    .describe('The navigation trees of the channel')
});
export type ChannelMapping = z.infer<typeof channelMappingSchema>;

export const channelCategorySchema = z.object({
  tree_code: z.string(),
  category: categoryRefSchema,
  origin: z
    .enum(['record', 'parent', 'mapping'])
    .describe('Set on the record, set on a parent variant, or mapped from a category'),
  from: categoryRefSchema.nullable().describe('The category whose mapping applies')
});
export type ChannelCategory = z.infer<typeof channelCategorySchema>;

const replacementSchema = z.object({
  category: categoryRefSchema,
  score: z.number().min(0).max(1)
});
const rankedReplacementSchema = replacementSchema.extend({ ai_recommended: z.boolean() });
export type RankedReplacement = z.infer<typeof rankedReplacementSchema>;

const affectedSchema = z.object({
  category: categoryRefSchema.describe('The category of the taxonomy that changed'),
  source: categoryRefSchema
    .nullable()
    .describe('The category mapped to it; null for the records placed in it one by one'),
  products: z.number().int(),
  suggestions: z.array(replacementSchema),
  preselected: z
    .object({ target_id: z.string().nullable() })
    .nullable()
    .describe('The decision the change list leads to, to be reviewed; a null target is to stay')
});
export type TaxonomyAffected = z.infer<typeof affectedSchema>;

const updateSummarySchema = z.object({
  id: z.string(),
  tree_code: z.string(),
  from_version: z.string(),
  to_version: z.string(),
  created_at: z.string(),
  changes: z.number().int(),
  open: z.number().int().describe('Mappings and placements still to be decided')
});
export type TaxonomyUpdateSummary = z.infer<typeof updateSummarySchema>;

const changeListProblemSchema = z.object({
  row: z.number().int().describe('Counted from 1, the header included'),
  old_id: z.string(),
  new_id: z.string(),
  reason: z.enum(['missing_id', 'unknown_old_id', 'unknown_new_id'])
});
export type ChangeListProblem = z.infer<typeof changeListProblemSchema>;

const updateSchema = updateSummarySchema.extend({
  change_list: z
    .object({
      file_name: z.string(),
      uploaded_at: z.string(),
      problems: z
        .array(changeListProblemSchema)
        .describe('Rows that do not match the versions; the old ids in them stay as inferred')
    })
    .nullable(),
  items: z.array(taxonomyChangeSchema.extend({ affected: z.array(affectedSchema) }))
});
export type TaxonomyUpdate = z.infer<typeof updateSchema>;

const decisionSchema = z.object({
  category_id: z.string().describe('The category of the taxonomy to move away from'),
  source_id: z
    .string()
    .nullable()
    .describe('The mapped category; null for the records placed in it one by one'),
  target_id: z
    .string()
    .nullable()
    .describe('The new category; null to stay, which only a category that still exists allows')
});
export type TaxonomyDecision = z.infer<typeof decisionSchema>;

const treeCodeSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/);
const workspaceParam = z.object({ workspace: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });
const mappingParams = idParams.extend({ tree: treeCodeSchema });
const ok = z.object({ ok: z.boolean() });

export const taxonomiesContract = {
  taxonomies: {
    import: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/taxonomies/import',
        successStatus: 202,
        description:
          'Imports a taxonomy into a new read-only tree, or a new version into the tree that holds it. Without a file, the current Google product taxonomy is fetched from Google.'
      })
      .input(
        workspaceParam.extend({
          source: taxonomySourceSchema,
          tree: treeCodeSchema,
          label: z.string().min(1).max(200),
          file: z.file().optional(),
          language: z
            .string()
            .regex(/^[a-z]{2}(-[A-Za-z]{2})?$/)
            .optional()
            .describe('For ETIM: the language the labels are read in; English by default'),
          retire_old_ids_on: z.iso.date().optional()
        })
      )
      .output(z.object({ job_id: z.string() })),
    importStatus: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/taxonomies/imports/{id}' })
      .input(idParams)
      .output(
        z.object({
          status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
          error: z.string().nullable()
        })
      )
  },
  categoryMappings: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/category-mappings' })
      .input(workspaceParam)
      .output(z.array(mappingSchema)),
    set: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/categories/{id}/mappings/{tree}',
        description: 'Maps an own category to a category of an imported taxonomy'
      })
      .input(mappingParams.extend({ target_id: z.string() }))
      .output(mappingSchema),
    remove: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/categories/{id}/mappings/{tree}'
      })
      .input(mappingParams)
      .output(ok),
    byChannel: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/channel-mappings',
        description:
          'Where each channel places the products of an own category, and how many it holds back'
      })
      .input(idParams)
      .output(z.array(channelMappingSchema)),
    incoming: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/mapped-from',
        description:
          'The own categories mapped to this category, in a channel tree or an imported taxonomy. Only mappings set on those categories, not those they pass on to their subcategories'
      })
      .input(idParams)
      .output(z.array(categoryRefSchema)),
    setNavigation: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/categories/{id}/navigation-mappings/{tree}',
        description:
          'Places an own category in categories of a channel tree, instead of where it was. None removes it from the tree'
      })
      .input(mappingParams.extend({ target_ids: z.array(z.string()).max(100) }))
      .output(z.object({ targets: z.array(categoryRefSchema) }))
  },
  channelCategories: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/channel-categories',
        description: 'The category each imported taxonomy places the record in'
      })
      .input(idParams)
      .output(z.array(channelCategorySchema))
  },
  taxonomyUpdates: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/category-trees/{tree}/updates' })
      .input(workspaceParam.extend({ tree: treeCodeSchema }))
      .output(z.array(updateSummarySchema)),
    get: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/taxonomy-updates/{id}' })
      .input(idParams)
      .output(updateSchema),
    setChangeList: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/taxonomy-updates/{id}/change-list',
        description:
          'Uploads a CSV or XLSX file with the columns old_id and new_id, which replaces the inferred splits and merges of the categories it lists. Several new ids are given as several rows, or in one cell separated by |, ; or a comma.'
      })
      .input(idParams.extend({ file: z.file() }))
      .output(updateSchema),
    removeChangeList: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/taxonomy-updates/{id}/change-list',
        description: 'Goes back to the inferred splits and merges. Applied decisions are kept.'
      })
      .input(idParams)
      .output(updateSchema),
    suggestReplacements: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/taxonomy-updates/{id}/suggest-replacements',
        description:
          'Ranks replacement categories for an open decision using the configured AI model and name and path matching.'
      })
      .input(idParams.extend({ change_id: z.string(), category_id: z.string() }))
      .output(z.object({ suggestions: z.array(rankedReplacementSchema) })),
    apply: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/taxonomy-updates/{id}/apply',
        description:
          'Moves mappings and placements to new categories. Also needs edit access to every record.'
      })
      .input(idParams.extend({ decisions: z.array(decisionSchema).min(1).max(1000) }))
      .output(z.object({ mappings: z.number().int(), records: z.number().int() }))
  }
};

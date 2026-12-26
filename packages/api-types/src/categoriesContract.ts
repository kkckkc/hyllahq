import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { entitySchema, entitySearchFilterSchema, identifierSchema } from './entitiesContract';
import { splitCriteria } from './categoryRuleParts';
import { ruleSays } from './recordFilterConversion';
import { type Condition, recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { taxonomySourceSchema } from './taxonomiesContract';

const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);

const categoryTreeSchema = z.object({
  workspace: z.string(),
  code: codeSchema,
  label: z.string(),
  kind: z.enum(['master', 'channel']).describe('There is at most one master taxonomy'),
  catalog_code: z
    .string()
    .nullable()
    .describe(
      'The catalog the tree belongs to; null for the whole workspace and always for the master'
    ),
  source: taxonomySourceSchema
    .nullable()
    .describe('Set for an imported taxonomy, whose categories are read-only'),
  source_version: z.string().nullable(),
  retire_old_ids_on: z
    .string()
    .nullable()
    .describe('When the channel stops accepting the ids a newer version dropped'),
  created_at: z.string()
});

/** The most criteria of which any must match. */
export const MAX_ANY_CRITERIA = 20;

/** Enough for every attribute filter of a rule and the other criteria next to them. */
const MAX_PREVIEW_CONDITIONS = 40;

/**
 * What a smart category can ask: the record list filters, without categories or readiness, which
 * can depend on a category, so no cycles.
 */
const categoryCriteriaSchema = entitySearchFilterSchema
  .omit({
    category_ids: true,
    uncategorized_tree: true,
    readiness: true,
    readiness_channel: true,
    readiness_locale: true
  })
  .extend({
    completeness_max: z
      .number()
      .int()
      .min(99)
      .max(99)
      .optional()
      .describe('99 keeps only incomplete records, as in a saved view')
  })
  .strict();

export type CategoryCriteria = z.infer<typeof categoryCriteriaSchema>;

const appliesToSchema = z
  .enum(['records', 'variants'])
  .optional()
  .describe(
    'What is matched: records at the top of their tree, also when left out, or the variants at the lowest level, by the values they hold or inherit'
  );

/** What a smart category held before there were conditions. */
export const categoryRuleSchema = categoryCriteriaSchema
  .extend({
    entity_type_id: z.string().describe('The record type the criteria are about'),
    applies_to: appliesToSchema,
    any_of: z
      .array(
        categoryCriteriaSchema.refine(criteria => splitCriteria(criteria).length === 1, {
          message: 'Give one criterion in each entry'
        })
      )
      .min(1)
      .max(MAX_ANY_CRITERIA)
      .optional()
      .describe('Matches what matches any of these, each one criterion; not with other criteria')
  })
  .strict()
  .refine(
    ({ entity_type_id: _, applies_to: __, any_of, ...criteria }) =>
      any_of === undefined || splitCriteria(criteria).length === 0,
    { message: 'Give either criteria that must all match or `any_of`' }
  )
  .describe('Search criteria in the shape of the record list filters and saved views');

export type CategoryRule = z.infer<typeof categoryRuleSchema>;

/** The fields a smart category cannot ask about: they can depend on a category, so no cycles. */
export const NOT_IN_CATEGORIES: readonly Condition['field'][] = [
  'category',
  'uncategorized',
  'readiness'
];

const smartCriteriaSchema = z.object({
  entity_type_id: z.string().describe('The record type the criteria are about'),
  applies_to: appliesToSchema,
  record_filter: recordFilterSchema
});

/** What a smart category follows. */
export type SmartCriteria = z.infer<typeof smartCriteriaSchema>;

const smartCriteriaInputSchema = smartCriteriaSchema.extend({
  record_filter: recordFilterInputSchema.refine(
    ({ conditions }) => conditions.every(({ field }) => !NOT_IN_CATEGORIES.includes(field)),
    { message: 'A smart category cannot ask about categories or readiness' }
  )
});

const oneForm = { message: 'criteria and the deprecated rule ask different things' };
const formsAgree = ({
  criteria,
  rule
}: {
  criteria?: SmartCriteria | null | undefined;
  rule?: CategoryRule | null | undefined;
}) => {
  if (criteria === undefined || rule === undefined) return true;
  if (criteria === null || rule === null) return criteria === rule;
  const { entity_type_id, applies_to = 'records', ...flat } = rule;
  return (
    entity_type_id === criteria.entity_type_id &&
    applies_to === (criteria.applies_to ?? 'records') &&
    ruleSays(flat, criteria.record_filter)
  );
};

/** Why a condition cannot be used. */
export const filterProblemSchema = z.object({
  condition: z.number().int().describe('Its place among the conditions, from 0'),
  kind: z
    .enum(['missing', 'unsupported'])
    .describe('It refers to something that is gone, or tests an attribute in a way it cannot be')
});
export type FilterProblem = z.infer<typeof filterProblemSchema>;

/** The most records that can be pinned, or excluded, along with creating a category. */
export const MAX_CATEGORY_EXCEPTIONS = 100;

const exceptionIds = z.array(z.string()).max(MAX_CATEGORY_EXCEPTIONS).default([]);
const exceptionsShape = {
  pinned_ids: exceptionIds.describe('Records in the smart category whatever its criteria say'),
  excluded_ids: exceptionIds.describe(
    'Records kept out of the smart category whatever its criteria say'
  )
};

export const categorySchema = z.object({
  id: z.string(),
  workspace: z.string(),
  tree_code: z.string(),
  parent_id: z.string().nullable().describe('Null for a root category'),
  code: codeSchema,
  label: z.string(),
  sort_order: z.number().int(),
  external_id: z.string().nullable().describe("The channel's own id, in an imported taxonomy"),
  retired: z
    .boolean()
    .describe('A newer version of the taxonomy no longer holds it; nothing new can be put in it'),
  criteria: smartCriteriaSchema
    .nullable()
    .describe('Set for a smart category, whose records follow them; null for a manual one'),
  rule: categoryRuleSchema
    .nullable()
    .optional()
    .describe('The criteria in the old form; left out when it cannot say the same')
    .meta({ deprecated: true }),
  created_at: z.string()
});

export const categoryReasonSchema = z
  .enum(['manual', 'rule', 'pinned'])
  .describe(
    'Why a record is in the category: placed by hand, matching the criteria of a smart category, or pinned in a smart category whatever its criteria say'
  );

export type CategoryReason = z.infer<typeof categoryReasonSchema>;

/** A category as one record is in it. */
export const recordCategorySchema = categorySchema.extend({ reason: categoryReasonSchema });

export type RecordCategory = z.infer<typeof recordCategorySchema>;

const categoryWithPathSchema = categorySchema.extend({
  problems: z
    .array(filterProblemSchema)
    .optional()
    .describe(
      'What keeps the criteria from being used, for one category. Its records then stay as they are'
    ),
  path: z.array(z.string()).describe('The labels from the root down to the category'),
  path_ids: z.array(z.string()).describe('The ids of the categories in `path`, in the same order')
});

const categoryStatsSchema = z.object({
  products: z
    .number()
    .int()
    .describe('Products in the category or one below it, that the user may see'),
  variants: z.number().int().describe('Variants placed in the category or one below it'),
  incomplete: z
    .number()
    .int()
    .describe('Products incomplete in at least one channel and locale the user may read'),
  entity_type_id: z
    .string()
    .nullable()
    .describe('The type with most products in the category, to open the list with; null if none'),
  incomplete_channel: z
    .string()
    .nullable()
    .describe('With the locale, the pair with most incomplete products, to filter the list by'),
  incomplete_locale: z.string().nullable()
});

const categoryEntitySchema = z.object({
  entity: entitySchema,
  title: z
    .string()
    .describe('The title of the record, or of its root for a variant; its id when none'),
  identifier: identifierSchema,
  variant: z.boolean(),
  editable: z
    .boolean()
    .describe('Whether the user may change the categories of the record without a proposal'),
  also_in: z
    .array(
      z.object({
        id: z.string(),
        tree_code: z.string(),
        tree_label: z.string(),
        path: z.array(z.string()).describe('The labels from the root down to the category')
      })
    )
    .describe('The other categories the record is placed in, of any tree')
});

const categoryMemberSchema = categoryEntitySchema.extend({
  reason: z
    .enum([...categoryReasonSchema.options, 'excluded'])
    .describe('Why the record is in the category, or `excluded` for one that is kept out of it'),
  overridden_at: z.string().nullable().describe('When the record was pinned or excluded'),
  overridden_by: z.string().nullable().describe('The id of the user who pinned or excluded it')
});

export type CategoryMember = z.infer<typeof categoryMemberSchema>;

const count = z.number().int();
const categoryCountsSchema = z.object({
  categories: z
    .array(z.object({ category_id: z.string(), entity_type_id: z.string(), count }))
    .describe('Categories without records are left out'),
  uncategorized: z
    .array(z.object({ entity_type_id: z.string(), count }))
    .describe('The records in no category of the tree, for each type that can be categorized')
});

const workspaceParam = z.object({ workspace: z.string() });
const treeParams = workspaceParam.extend({ tree: codeSchema });
const categoryParams = workspaceParam.extend({
  id: z.string().describe('The category')
});
const entityParams = workspaceParam.extend({
  id: z.string().describe('The entity')
});
const ok = z.object({ ok: z.boolean() });

/** Anyone signed in can read; trees and categories need schema.edit, assigning to records needs data.edit. */
export const categoriesContract = {
  categoryTrees: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/category-trees' })
      .input(workspaceParam)
      .output(z.array(categoryTreeSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/category-trees',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          kind: z.enum(['master', 'channel']).default('channel'),
          catalog_code: z.string().min(1).nullable().default(null),
          source: taxonomySourceSchema
            .nullable()
            .default(null)
            .describe('For an empty tree that the taxonomy of the channel is imported into')
        })
      )
      .output(categoryTreeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/category-trees/{tree}'
      })
      .input(
        treeParams.extend({
          label: label.optional(),
          catalog_code: z.string().min(1).nullable().optional()
        })
      )
      .output(categoryTreeSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/category-trees/{tree}',
        description:
          'Only an empty tree that is not the master and that no channel uses can be deleted'
      })
      .input(treeParams)
      .output(ok)
  },
  categories: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/category-trees/{tree}/categories',
        description: 'A flat list, ordered by sort order; clients build the tree from parent_id'
      })
      .input(treeParams)
      .output(z.array(categorySchema)),
    children: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/category-trees/{tree}/children',
        description:
          'The roots, or the direct children of a category, to open a large tree by level'
      })
      .input(treeParams.extend({ parent_id: z.string().optional() }))
      .output(z.array(categorySchema.extend({ has_children: z.boolean() }))),
    counts: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/category-trees/{tree}/counts',
        description:
          'How many records the caller can view are in each category or below it, and in none, ' +
          'for the entity types that can be categorized. A record counts once, with its ' +
          'variants. Not for an imported taxonomy'
      })
      .input(treeParams)
      .output(categoryCountsSchema),
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/categories/{id}' })
      .input(categoryParams)
      .output(categoryWithPathSchema),
    search: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/category-trees/{tree}/search',
        description: 'Categories whose name contains the text, or whose external id it is'
      })
      .input(
        treeParams.extend({
          query: z.string().min(1).max(200),
          limit: z.coerce.number().int().min(1).max(100).default(25)
        })
      )
      .output(z.array(categoryWithPathSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/category-trees/{tree}/categories',
        successStatus: 201,
        description:
          'A smart category can be created with records pinned in it or excluded from it, which takes the right to edit those records'
      })
      .input(
        treeParams
          .extend({
            code: codeSchema,
            label,
            parent_id: z.string().nullable().default(null),
            sort_order: z.number().int().default(0),
            criteria: smartCriteriaInputSchema.nullable().optional(),
            rule: categoryRuleSchema.nullable().optional().meta({ deprecated: true }),
            ...exceptionsShape
          })
          .refine(formsAgree, oneForm)
      )
      .output(categorySchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/categories/{id}'
      })
      .input(
        categoryParams
          .extend({
            label: label.optional(),
            sort_order: z.number().int().optional(),
            criteria: smartCriteriaInputSchema
              .nullable()
              .optional()
              .describe('Makes the category smart, or with null manual again; its members stay'),
            rule: categoryRuleSchema.nullable().optional().meta({ deprecated: true })
          })
          .refine(formsAgree, oneForm)
      )
      .output(categorySchema),
    move: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/categories/{id}/move',
        description: 'Moves a category, with its subtree, under another category of the same tree'
      })
      .input(
        categoryParams.extend({
          parent_id: z.string().nullable(),
          position: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe(
              'The place among the categories of the new parent, from 0 and not counting the moved one; past the end is last. They are renumbered. Left out, sort_order stays as it is.'
            )
        })
      )
      .output(categorySchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/categories/{id}',
        description: 'Only a category without children and without placed entities'
      })
      .input(categoryParams)
      .output(ok),
    stats: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/stats',
        description:
          'What the category and the categories below it hold, as far as the user may see'
      })
      .input(categoryParams)
      .output(categoryStatsSchema),
    previewRule: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/category-rule-preview',
        description: 'How many records the criteria match now, by status, and some of them'
      })
      .input(
        workspaceParam
          .extend({
            criteria: smartCriteriaInputSchema.optional(),
            rule: categoryRuleSchema.optional().meta({ deprecated: true }),
            ...exceptionsShape,
            conditions: z
              .array(categoryCriteriaSchema)
              .max(MAX_PREVIEW_CONDITIONS)
              .default([])
              .describe('With `rule`: criteria to count the matches of one by one')
              .meta({ deprecated: true })
          })
          .refine(({ criteria, rule }) => criteria !== undefined || rule !== undefined, {
            message: 'Give criteria'
          })
          .refine(formsAgree, oneForm)
      )
      .output(
        z.object({
          total: z.number().int().describe('The matches of the criteria, without the exceptions'),
          pinned_extra: z
            .number()
            .int()
            .describe('How many of the pinned records do not match the criteria'),
          excluded_matches: z
            .number()
            .int()
            .describe('How many of the excluded records match the criteria'),
          condition_counts: z
            .array(z.number().int())
            .describe(
              'How many records each condition of `criteria`, or of `conditions`, matches alone, in order'
            ),
          status_counts: z
            .object({
              draft: z.number().int(),
              active: z.number().int(),
              archived: z.number().int()
            })
            .describe('How many of the matches have each status; together the total'),
          sample: z
            .array(
              z.object({
                id: z.string(),
                title: z.string().nullable().describe('The title of the record; null when none'),
                identifier: identifierSchema,
                family_label: z.string()
              })
            )
            .describe('The first matches, as far as the user may see them')
        })
      ),
    entities: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/entities',
        description:
          'The records and variants placed in the category itself, not in one below it, latest first, as far as the user may see'
      })
      .input(
        categoryParams.extend({
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(categoryEntitySchema), total: z.number().int() })),
    members: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/members',
        description:
          'As `entities`, with why each record is in the category, or those excluded from a smart category; the latest placed or excluded first'
      })
      .input(
        categoryParams.extend({
          state: z.enum(['included', 'excluded']).default('included'),
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(categoryMemberSchema), total: z.number().int() }))
  },
  classification: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/categories'
      })
      .input(entityParams)
      .output(z.array(recordCategorySchema)),
    exclusions: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/category-exclusions',
        description: 'The smart categories the entity is excluded from, whatever their criteria say'
      })
      .input(entityParams)
      .output(z.array(categorySchema)),
    add: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/categories',
        description:
          'Places the entity in a category; it can be in many, in one or several trees. In a smart category an entity that does not match the criteria is pinned, and one that was excluded no longer is'
      })
      .input(entityParams.extend({ category_id: z.string() }))
      .output(categorySchema),
    remove: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/categories/{category_id}',
        description:
          'In a smart category an entity that matches the criteria is excluded, and one that was pinned no longer is'
      })
      .input(entityParams.extend({ category_id: z.string() }))
      .output(ok)
  }
};

export type CategoryWithPath = z.infer<typeof categoryWithPathSchema>;
export type CategoryTree = z.infer<typeof categoryTreeSchema>;
export type CategoryEntity = z.infer<typeof categoryEntitySchema>;
export type CategoryStats = z.infer<typeof categoryStatsSchema>;
export type CategoryCounts = z.infer<typeof categoryCountsSchema>;
export type Category = z.infer<typeof categorySchema>;

import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { filterProblemSchema } from './categoriesContract';
import { entitySchema, identifierSchema } from './entitiesContract';
import { countryCodeSchema, currencyCodeSchema, sizeSystemSchema } from './markets';
import { entityStatusSchema } from './recordBasics';
import { type Condition, recordFilterInputSchema, recordFilterSchema } from './recordFilter';

const catalogNameSchema = z.object({
  workspace: z.string(),
  code: z.string(),
  label: z.string()
});

/** What the conditions of a catalog cannot ask about: it depends on which catalogs a record is in. */
export const NOT_IN_CATALOGS: readonly Condition['field'][] = ['readiness'];

export const catalogCriterionSchema = z.object({
  entity_type_id: z.string().describe('The record type the conditions are about'),
  record_filter: recordFilterSchema
});

/** The conditions a catalog follows for the records of one type. */
export type CatalogCriterion = z.infer<typeof catalogCriterionSchema>;

/** The conditions of a catalog, or of a channel that narrows one, as they are given. */
export const criteriaInputSchema = z
  .array(
    catalogCriterionSchema.extend({
      record_filter: recordFilterInputSchema.refine(
        ({ conditions }) => conditions.every(({ field }) => !NOT_IN_CATALOGS.includes(field)),
        { message: 'These conditions cannot ask about readiness' }
      )
    })
  )
  .min(1)
  .refine(all => new Set(all.map(one => one.entity_type_id)).size === all.length, {
    message: 'Give the conditions of a record type once'
  });

const marketFields = {
  country: countryCodeSchema.nullable().describe('The country it sells in; null when not set'),
  size_system: sizeSystemSchema
    .nullable()
    .describe(
      'The size system customers there know; null when not set. For information: sizes are not converted'
    ),
  locale_codes: z
    .array(z.string().min(1))
    .describe('The locales of the channels that follow the catalog; empty when not set'),
  currency_codes: z
    .array(currencyCodeSchema)
    .describe(
      'The currencies of the channels that follow the catalog; empty when not set, which lets them take any'
    )
};

const marketInput = z.object(marketFields).partial().shape;

export const catalogSchema = catalogNameSchema.extend({
  ...marketFields,
  criteria: z
    .array(catalogCriterionSchema)
    .nullable()
    .describe(
      'The conditions that fill the catalog, for each record type that has any; records of other ' +
        'types are added by hand. Null when all are'
    )
});

/** The most exceptions that can be changed along with a catalog. */
export const MAX_CATALOG_EXCEPTIONS = 100;

const workspaceParam = z.object({ workspace: z.string() });
const catalogParams = workspaceParam.extend({ catalog: z.string() });
const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);
const ok = z.object({ ok: z.boolean() });
const entityParams = workspaceParam.extend({ id: z.string() });

/**
 * Anyone with access to the workspace can read. Changing catalogs requires schema edit rights;
 * changing which catalogs a record is in requires data edit rights.
 */
export const assortmentModeSchema = z.enum(['inherit', 'include', 'exclude']);
export type AssortmentMode = z.infer<typeof assortmentModeSchema>;
export const assortmentSettingSchema = catalogNameSchema.extend({
  mode: assortmentModeSchema.describe(
    'What is set on the record itself. A product that follows the conditions of the catalog has `inherit`'
  ),
  inherited: z.boolean(),
  included: z.boolean(),
  follows_rule: z
    .boolean()
    .describe('Whether the catalog has conditions for products of this type'),
  by_rule: z
    .boolean()
    .describe(
      'In the catalog because the record, or the one it inherits from, meets the conditions'
    ),
  editable: z.boolean()
});

const exceptionsSchema = z
  .array(z.object({ entity_id: z.string(), mode: assortmentModeSchema }))
  .max(MAX_CATALOG_EXCEPTIONS)
  .refine(all => new Set(all.map(one => one.entity_id)).size === all.length, {
    message: 'Give a record once'
  })
  .describe(
    'Products to always include, never include, or with `inherit` leave to the conditions again. ' +
      'Others keep their setting. Takes the right to edit those records'
  );
export type CatalogExceptionInput = z.infer<typeof exceptionsSchema>[number];

export const catalogRecordSchema = z.object({
  id: z.string(),
  title: z.string().nullable().describe('The title of the record; null when none'),
  identifier: identifierSchema,
  family_label: z.string()
});

export const catalogRulePreviewSchema = z.object({
  total: z.number().int().describe('The matches of all conditions, without the exceptions'),
  joins: z.number().int().describe('Products that saving would add to the catalog'),
  leaves: z.number().int().describe('Products that saving would take out of the catalog'),
  status_counts: z
    .record(entityStatusSchema, z.number().int())
    .describe('How many of the matches have each status; together the total'),
  types: z
    .array(
      z.object({
        entity_type_id: z.string(),
        total: z.number().int(),
        condition_counts: z
          .array(z.number().int())
          .describe('How many records each condition matches alone, in order')
      })
    )
    .describe('The matches of each record type, in the order given'),
  sample: z
    .array(catalogRecordSchema)
    .describe('The first matches, as far as the user may see them')
});
export type CatalogRulePreview = z.infer<typeof catalogRulePreviewSchema>;

const catalogExceptionSchema = catalogRecordSchema
  .omit({ family_label: true })
  .extend({ entity_type_id: z.string(), mode: z.enum(['include', 'exclude']) });
export type CatalogException = z.infer<typeof catalogExceptionSchema>;

export const catalogProblemSchema = filterProblemSchema.extend({ entity_type_id: z.string() });
export type CatalogProblem = z.infer<typeof catalogProblemSchema>;

export const catalogSizesSchema = z.object({
  records: z.number().int().describe('Records in the workspace that are not archived'),
  catalogs: z.array(
    z.object({
      catalog: z.string(),
      records: z.number().int().describe('Of those, records effectively in the catalog')
    })
  )
});

const catalogTypeSchema = z.object({
  entity_type_id: z.string(),
  products: z.number().int().describe('Records that are not a variant'),
  variants: z.number().int()
});

const catalogAttributeSchema = z.object({
  attribute_id: z.string(),
  records: z
    .number()
    .int()
    .describe(
      'Records of the catalog that hold a value of their own for it, in any locale, not counting those of rules'
    ),
  defaulted: z
    .number()
    .int()
    .describe('Records of the catalog that hold a value for it that a rule wrote, in any locale')
});

const catalogReadinessSchema = z.object({
  channel: z.string(),
  locale: z.string().describe("'' when the channel has no enabled locale"),
  entity_type_id: z.string(),
  records: z.number().int().describe('Records something is required of, variants included'),
  complete: z.number().int().describe('Of those, records with every required value'),
  incomplete_products: z
    .number()
    .int()
    .describe('Records that lack a required value and are not a variant')
});
export type CatalogReadiness = z.infer<typeof catalogReadinessSchema>;

export const catalogOverviewSchema = z.object({
  types: z.array(catalogTypeSchema).describe('The record types with records in the catalog'),
  attributes: z
    .array(catalogAttributeSchema)
    .describe('Every attribute that can have a value for one catalog, also those without any'),
  completeness: z
    .array(catalogReadinessSchema)
    .describe('How complete the records are, for each channel of the catalog')
});
export type CatalogOverview = z.infer<typeof catalogOverviewSchema>;

export const catalogsContract = {
  catalogs: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/catalogs' })
      .input(workspaceParam)
      .output(z.array(catalogSchema)),
    sizes: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalog-sizes',
        description:
          'How many records each catalog holds, products and variants alike, counting only what the caller can view'
      })
      .input(workspaceParam)
      .output(catalogSizesSchema),
    overview: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalogs/{catalog}/overview',
        description:
          'What a catalog holds, which attributes have values for it and how complete its records ' +
          'are. Leaves out archived records and counts only what the caller can view'
      })
      .input(catalogParams)
      .output(catalogOverviewSchema),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/catalogs',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          ...marketInput,
          criteria: criteriaInputSchema.nullable().default(null),
          exceptions: exceptionsSchema.default([])
        })
      )
      .output(catalogSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description:
          'The code is fixed. Fields left out are kept. Changed conditions move records in and out ' +
          'at once. For a type that gets conditions they replace what was added by hand, but for ' +
          'the exceptions given; for one that no longer has any the records stay. Changed locales and ' +
          'currencies apply at once to the channels that follow the catalog'
      })
      .input(
        catalogParams.extend({
          label: label.optional(),
          ...marketInput,
          criteria: criteriaInputSchema
            .nullable()
            .optional()
            .describe('The conditions of all record types that have any; null for none'),
          exceptions: exceptionsSchema.default([])
        })
      )
      .output(catalogSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description:
          'Returns 409 if the catalog is in use by a channel, category tree, record or member grant, including a channel assigned concurrently'
      })
      .input(catalogParams)
      .output(ok),
    entities: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalogs/{catalog}/entities',
        description: 'The records in the catalog'
      })
      .input(catalogParams)
      .output(z.array(entitySchema)),
    previewRule: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/catalog-rule-preview',
        description:
          'How many records conditions match now, and how many products would join and leave the ' +
          'catalog if they were saved. Counts only what the caller can view'
      })
      .input(
        workspaceParam.extend({
          catalog: z.string().optional().describe('Left out for a catalog that is not made yet'),
          criteria: criteriaInputSchema,
          exceptions: exceptionsSchema.default([])
        })
      )
      .output(catalogRulePreviewSchema),
    exceptions: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalogs/{catalog}/exceptions',
        description:
          'The products that are in the catalog, or kept out of it, whatever its conditions say'
      })
      .input(
        catalogParams.extend({
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(catalogExceptionSchema), total: z.number().int() })),
    problems: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalogs/{catalog}/problems',
        description:
          'The conditions that cannot be used. Records of their type then stay as they are'
      })
      .input(catalogParams)
      .output(z.array(catalogProblemSchema))
  },
  assortment: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/catalogs',
        description: 'The effective catalogs a record is in, including inheritance and rollup'
      })
      .input(entityParams)
      .output(z.array(catalogNameSchema)),
    settings: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}/catalog-assortment' })
      .input(entityParams)
      .output(z.array(assortmentSettingSchema)),
    set: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/entities/{id}/catalogs/{catalog}' })
      .input(entityParams.extend({ catalog: codeSchema, mode: assortmentModeSchema }))
      .output(ok),
    add: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/catalogs',
        description: 'Sets explicit inclusion in a catalog; repeating the setting changes nothing'
      })
      .input(entityParams.extend({ catalog_code: codeSchema }))
      .output(catalogNameSchema),
    remove: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/catalogs/{catalog}'
      })
      .input(entityParams.extend({ catalog: z.string() }))
      .output(ok)
  }
};

export type CatalogName = z.infer<typeof catalogNameSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export type CatalogSizes = z.infer<typeof catalogSizesSchema>;

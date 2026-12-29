import { taxonomySourceSchema } from './taxonomiesContract';
import {
  channelAttributeMappingInputSchema,
  channelTemplateSchema,
  contentGenerationSchema
} from './channelsContract';
import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { sourcesSchema } from './attributeOwnership';
import { assetRuleTypeSchema, deliveryModeSchema, renditionSchema } from './assetDeliveryContract';
import { assetKindSchema } from './assetsContract';
import { capabilitySchema } from './permissions';
import { typeAssetRolesSchema } from './allowedAssetRoles';
import { entityTypeIconSchema } from './entityTypeIcons';
import { identifierTypeCodeSchema, identifierTypeSchema } from './identifierTypes';
import { countryCodeSchema, currencyCodeSchema, sizeSystemSchema } from './markets';
import { criterionKinds } from './quality';
import { assetRequirementSchema } from './requirementsContract';
import {
  attributeConditionOf,
  codedConditionSchemas,
  familyConditionSchema,
  MAX_FILTER_CONDITIONS,
  uncategorizedConditionSchema
} from './recordFilter';
import { catalogsFit, checksOrActs, hasWholeActions } from './ruleActionConversion';
import {
  MAX_CHECK_MESSAGE,
  MAX_RULE_ACTIONS,
  defaultValueFields,
  ruleCurrencySchema,
  rulePairFields,
  ruleModes,
  ruleOutputs,
  ruleRunTimes,
  ruleSeverities
} from './rulesContract';
import { templateLimitSchema } from './templateLimit';
import { attributeColumnSchema, linkColumnSchema, matchSchema } from './transfersContract';

export const MODEL_FORMAT = 'hyllahq.model';
export const MODEL_VERSION = 1;

/** Everything in a model document is named by code, never by the id it has in one workspace. */
const code = z.string().min(1).max(200);
const label = z.string().max(400);
const labels = z
  .record(code, label)
  .optional()
  .describe('The name in other locales than the model language; left as it is when left out');
const codes = z.array(code);
const sortOrder = z.number().int();

const modelScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('global') }),
  z.object({ kind: z.literal('entity_type'), code }),
  z.object({ kind: z.literal('family'), entity_type: code, code }),
  z.object({ kind: z.literal('plugin'), code })
]);

const requirementSchema = z.object({ channel: code, attribute: code });
/** Assets are required by role, which has a code of its own. */
const assetRequirementsSchema = z
  .array(assetRequirementSchema)
  .optional()
  .describe('Left as they are when left out');
const config = z.record(z.string(), z.unknown());

const modelRuleFilterSchema = z.object({
  match: z.enum(['all', 'any']),
  conditions: z
    .array(z.union([attributeConditionOf({ attribute: code }), familyConditionSchema]))
    .max(MAX_FILTER_CONDITIONS)
});

/** The filter of a rule, with the codes of attributes and families in place of their ids. */
export type ModelRuleFilter = z.infer<typeof modelRuleFilterSchema>;

const copiedFromSchema = z.object({
  attribute: code,
  locale: z.string().optional(),
  channel: z.string().optional()
});

/** The kinds of actions of a rule, each with these fields beside its own. */
const ruleActionsOfKinds = <Default extends z.ZodRawShape, Other extends z.ZodRawShape>(
  onDefault: Default,
  onOther: Other
) =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('default'), ...defaultValueFields, ...onDefault }),
    z.object({
      kind: z.literal('copy'),
      from: copiedFromSchema.describe(
        'As on a rule: without a locale or channel, the one written is copied from'
      ),
      ...onOther
    }),
    z.object({
      kind: z.literal('derive'),
      template: z.string(),
      limit: templateLimitSchema.optional(),
      ...onOther
    }),
    z.object({
      kind: z.literal('calculate'),
      formula: z.string(),
      currency: ruleCurrencySchema.optional(),
      ...onOther
    }),
    z.object({
      kind: z.literal('map'),
      from: copiedFromSchema,
      ...rulePairFields,
      ...onOther
    })
  ]);

const modelConditionSchema = z.union([
  attributeConditionOf({ attribute: code }),
  z.discriminatedUnion('field', [familyConditionSchema, ...codedConditionSchemas])
]);

const modelFilterOf = <Condition extends z.ZodType>(condition: Condition) =>
  z.object({
    match: z.enum(['all', 'any']),
    conditions: z.array(condition).max(MAX_FILTER_CONDITIONS)
  });

const modelCriteriaSchema = z.object({
  entity_type: code,
  applies_to: z.enum(['records', 'variants']).optional().describe('`records` when left out'),
  record_filter: modelFilterOf(modelConditionSchema)
});

const modelCatalogCriterionSchema = z.object({
  entity_type: code,
  record_filter: modelFilterOf(
    z.union([
      modelConditionSchema,
      z.object({
        field: z.literal('category'),
        op: z.enum(['any_of', 'none_of']),
        values: z.array(z.object({ tree: code, code })).min(1)
      }),
      uncategorizedConditionSchema
    ])
  )
});

/** What a catalog follows for one record type, with codes in place of ids. */
export type ModelCatalogCriterion = z.infer<typeof modelCatalogCriterionSchema>;

/** What a smart category follows, with the codes of what it refers to in place of ids. */
export type ModelCriteria = z.infer<typeof modelCriteriaSchema>;
export type ModelCategoryFilter = ModelCriteria['record_filter'];
export type ModelCondition = ModelCategoryFilter['conditions'][number];

export const modelSectionSchemas = {
  catalogs: z.object({
    code,
    label,
    criteria: z
      .array(modelCatalogCriterionSchema)
      .min(1)
      .nullable()
      .optional()
      .describe(
        'The conditions that fill the catalog, by record type, with codes in place of ids; null ' +
          'when it is filled by hand. Left as they are when left out'
      ),
    country: countryCodeSchema.nullable().optional().describe('Left out keeps what is set'),
    size_system: sizeSystemSchema.nullable().optional().describe('Left out keeps what is set'),
    locales: codes.optional().describe('Left out keeps what is set'),
    currencies: z.array(currencyCodeSchema).optional().describe('Left out keeps what is set')
  }),
  locales: z.object({
    code,
    label,
    fallback_code: code.nullable(),
    enabled: z.boolean(),
    review_translations: z.boolean().optional(),
    is_model_language: z
      .boolean()
      .optional()
      .describe('Whether every `label` with `labels` is in this locale')
  }),
  attribute_groups: z.object({
    code,
    label,
    labels,
    scope: modelScopeSchema,
    sort_order: sortOrder,
    sources: sourcesSchema.nullable()
  }),
  attributes: z.object({
    code,
    label,
    labels,
    description: z.string(),
    type: code,
    config,
    scope: modelScopeSchema,
    localizable: z.boolean(),
    scopable: z.boolean(),
    key_attribute: z.boolean(),
    overridable: z.boolean(),
    sources: sourcesSchema.nullable(),
    sort_order: sortOrder,
    archived: z.boolean(),
    groups: codes
  }),
  entity_types: z.object({
    code,
    label,
    labels,
    icon: entityTypeIconSchema.nullable().optional(),
    sort_order: sortOrder,
    plugin: z.string().nullable(),
    base_groups: codes,
    /** Absent, or null in documents from before types always listed their roles, which leaves them as they are. */
    asset_roles: z.preprocess(value => value ?? undefined, typeAssetRolesSchema.optional()),
    can_be_categorized: z.boolean().optional().describe('Left as it is when left out'),
    identifier_types: z
      .array(identifierTypeSchema)
      .optional()
      .describe('Left as they are when left out'),
    primary_identifier: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('attribute'), attribute: code }),
        z.object({ kind: z.literal('identifier_type'), code: identifierTypeCodeSchema })
      ])
      .nullable()
      .optional()
      .describe('What identifies the records of the type; left as it is when left out'),
    title_attribute: code
      .nullable()
      .optional()
      .describe('The attribute that names the records of the type; left as it is when left out'),
    hidden_attributes: codes
      .optional()
      .describe('Attributes records of the type do not have; left as they are when left out'),
    requirements: z.array(requirementSchema),
    asset_requirements: assetRequirementsSchema
  }),
  families: z.object({
    entity_type: code,
    code,
    label,
    labels,
    sort_order: sortOrder,
    groups: codes,
    hidden_attributes: codes
      .optional()
      .describe('Attributes records of the family do not have; left as they are when left out'),
    requirements: z.array(requirementSchema),
    asset_requirements: assetRequirementsSchema
  }),
  variant_definitions: z.object({
    entity_type: code,
    family: code,
    code,
    label,
    levels: z.array(z.object({ axes: codes, attributes: codes })).min(1)
  }),
  category_trees: z.object({
    code,
    label,
    kind: z.enum(['master', 'channel']),
    catalog: code.nullable(),
    /** An imported taxonomy, whose categories are imported from the channel's own file. */
    source: taxonomySourceSchema.nullable().default(null)
  }),
  categories: z.object({
    tree: code,
    code,
    parent: code.nullable(),
    label,
    sort_order: sortOrder,
    criteria: modelCriteriaSchema
      .nullable()
      .optional()
      .describe(
        'As on a smart category, with the codes of entity types, attributes and families in ' +
          'place of ids; null for a manual one. Left as they are when left out'
      )
  }),
  category_mappings: z.object({
    tree: code,
    category: code,
    target_tree: code,
    target: z.string().min(1).max(60).describe("The channel's own id of the category")
  }),
  navigation_mappings: z.object({
    tree: code,
    category: code,
    target_tree: code,
    targets: z.array(code).min(1).describe('The codes of the categories it is placed in')
  }),
  channels: z.object({
    code,
    label,
    catalog: code.nullable(),
    criteria: z
      .array(modelCatalogCriterionSchema)
      .min(1)
      .nullable()
      .optional()
      .describe(
        'The conditions that narrow what the channel sends of its catalog, by record type, with ' +
          'codes in place of ids; null for none. Left as they are when left out'
      ),
    locales: codes.nullable().describe('Null follows the catalog of the channel'),
    category_trees: z.array(
      z.object({ tree: code, role: z.enum(['navigation', 'classification']) })
    ),
    requires_category: z
      .boolean()
      .optional()
      .describe('Left out keeps the setting of the workspace'),
    syndication_level: z.number().int().nonnegative().nullable(),
    currencies: codes.nullable().describe('Null follows the catalog of the channel'),
    mappings: z.array(
      channelAttributeMappingInputSchema.omit({ attribute_id: true }).extend({ attribute: code })
    ),
    templates: z.array(channelTemplateSchema).default([]),
    content_generation: contentGenerationSchema.nullable().optional(),
    assets: z.object({
      video: deliveryModeSchema,
      document: deliveryModeSchema,
      renditions: z.array(renditionSchema),
      rules: z.array(
        z.object({
          id: z.string(),
          type: assetRuleTypeSchema,
          role: code.nullable(),
          count: z.number().int().nullable()
        })
      )
    })
  }),
  relation_types: z.object({
    code,
    label,
    source_label: label,
    target_label: label,
    source_entity_types: codes,
    target_entity_types: codes,
    fields: z.array(
      z.object({
        key: code,
        label,
        kind: z.enum(['integer', 'decimal', 'text', 'boolean']),
        required: z.boolean(),
        min: z.number().optional()
      })
    ),
    unique_endpoint_pair: z.boolean(),
    acyclic: z.boolean(),
    sort_order: sortOrder
  }),
  asset_roles: z.object({
    code,
    label,
    kinds: z.array(assetKindSchema),
    single: z.boolean(),
    demote_to: code.nullable(),
    alt_required: z.boolean(),
    sort_order: sortOrder
  }),
  quality_criteria: z.object({
    entity_type: code,
    kind: z.enum(criterionKinds),
    channel: code.nullable(),
    weight: z.number().int(),
    config: config.describe('As on a criterion, with attribute codes in place of attribute ids')
  }),
  ignored_words: z.object({
    locale: z.string().describe("'' for every locale"),
    word: z.string()
  }),
  rules: z.object({
    code,
    entity_type: code,
    name: z.string(),
    enabled: z
      .boolean()
      .describe('Read when there is no `status`: false also removes the values of the rule'),
    status: z
      .enum(['active', 'paused'])
      .optional()
      .describe('Left out in older documents, which have only `enabled`. Drafts are not included'),
    record_filter: modelRuleFilterSchema
      .optional()
      .describe(
        'As on a rule, with the codes of attributes and families in place of ids. Left out in ' +
          'older documents, which have `families` and `conditions`'
      ),
    families: codes
      .optional()
      .describe('In older documents; not read beside `record_filter`')
      .meta({ deprecated: true }),
    conditions: z
      .array(
        z.discriminatedUnion('operator', [
          z.object({ operator: z.literal('equals'), attribute: code, value: z.unknown() }),
          z.object({ operator: z.literal('is_empty'), attribute: code }),
          z.object({ operator: z.literal('is_not_empty'), attribute: code })
        ])
      )
      .optional()
      .describe('In older documents; left out keeps the conditions of the workspace')
      .meta({ deprecated: true }),
    locales: z.array(z.string()).optional(),
    channels: z.array(z.string()).optional(),
    catalogs: z
      .array(z.string())
      .optional()
      .describe('Left out in older documents, as when a rule is updated'),
    mode: z.enum(ruleModes).optional(),
    output: z
      .enum(ruleOutputs)
      .optional()
      .describe('Left out in older documents, which keeps what the rule of the workspace has'),
    runs: z.enum(ruleRunTimes).optional().describe('As `output`; always on_change for a check'),
    actions: z
      .array(ruleActionsOfKinds({ attribute: code }, { attribute: code }))
      .max(MAX_RULE_ACTIONS)
      .optional()
      .describe(
        'As on a rule, with `locales`, `channels` and `mode`. Left out in older documents, which ' +
          'have `target` and `action`'
      ),
    check: z
      .object({
        requirement: modelRuleFilterSchema,
        severity: z.enum(ruleSeverities),
        message: z.string().min(1).max(MAX_CHECK_MESSAGE)
      })
      .optional()
      .describe('For a check, which has no actions; left out for a rule that writes'),
    target: z
      .object({
        attribute: code,
        locales: z.array(z.string()),
        channels: z.array(z.string())
      })
      .optional()
      .describe('In older documents; not read beside `actions`')
      .meta({ deprecated: true }),
    action: ruleActionsOfKinds({}, { mode: z.enum(ruleModes) })
      .optional()
      .describe('In older documents, beside `target`')
      .meta({ deprecated: true })
  }),
  import_sources: z.object({
    code,
    name: z.string(),
    match: matchSchema,
    columns: z.array(
      z.union([
        attributeColumnSchema.omit({ attribute_id: true }).extend({ attribute: code }),
        linkColumnSchema
      ])
    ),
    create: z.object({ entity_type: code, family: code, catalogs: codes }).nullable()
  }),
  roles: z.object({
    label,
    description: z.string(),
    capabilities: z.array(capabilitySchema)
  })
};

export type ModelSection = keyof typeof modelSectionSchemas;

export const MODEL_SECTIONS = Object.keys(modelSectionSchemas) as ModelSection[];

const section = <T extends z.ZodType>(item: T) => z.array(item).optional();

/**
 * The configuration of a workspace: no records, values, members or secrets. A section left out
 * is left as it is by an import.
 */
export const modelDocumentSchema = z.object({
  format: z.literal(MODEL_FORMAT),
  version: z.literal(MODEL_VERSION),
  catalogs: section(modelSectionSchemas.catalogs),
  locales: section(modelSectionSchemas.locales),
  attribute_groups: section(modelSectionSchemas.attribute_groups),
  attributes: section(modelSectionSchemas.attributes),
  entity_types: section(modelSectionSchemas.entity_types),
  families: section(modelSectionSchemas.families),
  variant_definitions: section(modelSectionSchemas.variant_definitions),
  category_trees: section(modelSectionSchemas.category_trees),
  categories: section(modelSectionSchemas.categories),
  channels: section(modelSectionSchemas.channels),
  category_mappings: section(modelSectionSchemas.category_mappings),
  navigation_mappings: section(modelSectionSchemas.navigation_mappings),
  relation_types: section(modelSectionSchemas.relation_types),
  asset_roles: section(modelSectionSchemas.asset_roles),
  quality_criteria: section(modelSectionSchemas.quality_criteria),
  ignored_words: section(modelSectionSchemas.ignored_words),
  rules: section(
    modelSectionSchemas.rules
      .refine(hasWholeActions, {
        message: 'Give locales, channels, mode and actions'
      })
      .refine(checksOrActs, {
        message: 'A check needs locales and the channels it is for, and has no actions'
      })
      .refine(catalogsFit, {
        message: "A rule for catalogs has only defaults, no check, and ['*'] for its channels"
      })
  ),
  import_sources: section(modelSectionSchemas.import_sources),
  roles: section(modelSectionSchemas.roles)
});

const sectionSchema = z.enum(MODEL_SECTIONS as [ModelSection, ...ModelSection[]]);

export const modelChangeSchema = z.object({
  section: sectionSchema,
  key: z.string().describe('Names the item within its section'),
  label: z.string(),
  action: z
    .enum(['add', 'change', 'remove'])
    .describe('remove: only in the target workspace; done only when removal is asked for'),
  fields: z.array(z.string()).describe('The fields that differ, for a change'),
  criteria: z
    .object({ before: modelCriteriaSchema.nullable(), after: modelCriteriaSchema.nullable() })
    .optional()
    .describe('What a category follows here and after the import, when that differs'),
  note: z.string().optional().describe('What an import does differently for this item')
});

export const modelImportReportSchema = z.object({
  changes: z.array(modelChangeSchema),
  problems: z
    .array(z.object({ section: sectionSchema, key: z.string(), message: z.string() }))
    .describe('Changes that cannot be made; nothing is applied while there are any'),
  value_losses: z
    .array(
      z.object({
        section: sectionSchema,
        key: z.string(),
        count: z.number().int(),
        message: z.string()
      })
    )
    .describe('Stored values that cannot be kept; applying needs discard_values'),
  notes: z.array(z.string()),
  plan_hash: z
    .string()
    .describe('Identifies what was previewed, so that apply can refuse a changed workspace')
});

const workspaceParam = z.object({ workspace: z.string() });
const importInput = workspaceParam.extend({
  document: modelDocumentSchema,
  remove: z.boolean().default(false).describe('Also remove what is only in the target workspace')
});

export const modelTransferContract = {
  modelTransfer: {
    export: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/model',
        description:
          'The data model and settings of the workspace, to import into another. Holds no ' +
          'records, members or secrets. Roles are included for those who can manage members'
      })
      .input(workspaceParam)
      .output(modelDocumentSchema),
    preview: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/model/preview',
        description: 'Reports what importing the document would do. Changes nothing'
      })
      .input(importInput)
      .output(modelImportReportSchema),
    apply: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/model/apply',
        description:
          'Imports the document in one transaction. Changes nothing when there are problems, ' +
          'when values cannot be kept and discard_values is not set, or when the outcome is no ' +
          'longer the one previewed'
      })
      .input(
        importInput.extend({
          discard_values: z
            .boolean()
            .default(false)
            .describe('Remove the stored values that cannot be kept'),
          plan_hash: z.string().describe('From the preview')
        })
      )
      .output(modelImportReportSchema.extend({ applied: z.boolean() }))
  }
};

export type ModelDocument = z.infer<typeof modelDocumentSchema>;
export type ModelItem<S extends ModelSection> = z.infer<(typeof modelSectionSchemas)[S]>;
export type ModelChange = z.infer<typeof modelChangeSchema>;
export type ModelImportReport = z.infer<typeof modelImportReportSchema>;

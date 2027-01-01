import { taxonomySourceSchema } from './taxonomiesContract';
import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import {
  catalogCriterionSchema,
  catalogProblemSchema,
  catalogRulePreviewSchema,
  criteriaInputSchema
} from './catalogsContract';
import { currencyCodeSchema } from './markets';
import { passportAccessLevelSchema } from './passportAccess';
import { structuredDataSchema } from './structuredData';
import { templateLimitSchema } from './templateLimit';

/** What a category tree is used for by a channel. More roles can be added later. */
export const CHANNEL_TREE_ROLES = ['navigation', 'classification'] as const;
export const channelTreeRoleSchema = z.enum(CHANNEL_TREE_ROLES);
export type ChannelTreeRole = z.infer<typeof channelTreeRoleSchema>;

export const channelTreeSchema = z.object({
  tree_code: z.string(),
  role: channelTreeRoleSchema.describe(
    'navigation is how the channel lets people browse; classification is the taxonomy it exports'
  )
});

const valueMapSchema = z.record(z.string().min(1).max(500), z.string().min(1).max(500));
const localeCodeSchema = z.string().min(1);

export const channelAttributeMappingSchema = z.object({
  attribute_id: z.string(),
  target_field: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('The name the channel uses for the attribute; exports use it as the key'),
  unit: z
    .string()
    .min(1)
    .nullable()
    .default(null)
    .describe('The unit a measurement is converted to; null keeps the unit of the value'),
  decimals: z
    .number()
    .int()
    .min(0)
    .max(6)
    .nullable()
    .default(null)
    .describe('The decimals a converted measurement is rounded to; needs a unit'),
  value_map: valueMapSchema
    .default({})
    .describe(
      "The channel's own values for select, multi-select, boolean and text attributes, by option code, `true` or `false`, or the exact text. Other values are sent as they are"
    ),
  locale_value_maps: z
    .record(localeCodeSchema, valueMapSchema)
    .default({})
    .describe(
      'Values that replace those of value_map in a locale and the locales that fall back to it'
    ),
  passport_access: passportAccessLevelSchema.describe(
    "Who sees the attribute in the channel's digital product passport. Anything but `public` is left out of the public page and data, and shown only to readers with an access code for it. Exports and deliveries are not affected"
  )
});

/** A mapping as it is sent: what is left out never makes a restricted attribute public. */
export const channelAttributeMappingInputSchema = channelAttributeMappingSchema.extend({
  passport_access: passportAccessLevelSchema
    .optional()
    .describe(
      "Who sees the attribute in the channel's digital product passport. Left out keeps what the attribute has in the channel, or `public` for one that was not mapped"
    )
});

export const channelTemplateSchema = z.object({
  target_field: z.string().trim().min(1).max(100).describe('The field of the export it fills'),
  template: z
    .string()
    .min(1)
    .max(2000)
    .describe(
      '`{code}` inserts the value of an attribute, `{code[0]}` one option of a multi-select (counted from 0), `{code[0].column}` one cell of a table and `{join(a, b[*].column, ", ")}` several values with a separator between them, without empty ones or duplicates. `[ ]` is left out when a value inside it is missing, and `\\` escapes these characters'
    ),
  locale_templates: z
    .record(localeCodeSchema, z.string().min(1).max(2000))
    .default({})
    .describe('Templates for a locale and the locales that fall back to it'),
  limit: templateLimitSchema
    .optional()
    .describe(
      'The most the field can hold, in every locale; a longer text is cut after a whole word'
    )
});

export const CONTENT_KINDS = ['title', 'description', 'bullets'] as const;
export const contentKindSchema = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof contentKindSchema>;

const contentTargetSchema = z.object({
  attribute: z.string().min(1).describe('Code of a localizable, channel-scoped content attribute'),
  max_length: z.number().int().min(1).max(100000)
});
export const contentGenerationSchema = z.object({
  tone: z.string().max(2000),
  title: contentTargetSchema.nullable(),
  description: contentTargetSchema.nullable(),
  bullets: contentTargetSchema
    .extend({
      max_bullets: z.number().int().min(1).max(50),
      max_bullet_length: z.number().int().min(1).max(10000)
    })
    .nullable()
});
export type ContentGeneration = z.infer<typeof contentGenerationSchema>;

/** Whether a channel uses what its catalog has, or has its own. */
export const settingSourceSchema = z.enum(['catalog', 'channel']);
export type SettingSource = z.infer<typeof settingSourceSchema>;

export const channelSchema = z.object({
  workspace: z.string(),
  code: z.string(),
  label: z.string(),
  catalog_code: z.string().nullable().describe('The catalog the channel belongs to, if any'),
  criteria: z
    .array(catalogCriterionSchema)
    .nullable()
    .describe(
      'The conditions that records of its catalog must also meet to be sent, for each record type ' +
        'that has any. They are held against products, which their variants follow. Records of other ' +
        'types are all sent. Null when the channel sends everything in its catalog'
    ),
  locale_codes: z
    .array(z.string())
    .describe('The locales the channel publishes in, whether its own or those of its catalog'),
  locales_from: settingSourceSchema.describe(
    '`catalog` when the channel follows the locales of its catalog, `channel` when it has its own'
  ),
  category_trees: z
    .array(channelTreeSchema)
    .describe('The category trees the channel uses; a tree can serve several channels'),
  requires_category: z
    .boolean()
    .describe(
      'Whether records without a category are held back: the one in the imported taxonomy the channel classifies by or, without such a taxonomy, one in a navigation tree'
    ),
  syndication_level: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .describe('The variant level the channel syndicates; null means the root'),
  currency_codes: z
    .array(currencyCodeSchema)
    .describe(
      'The currencies the channel takes, whether its own or those of its catalog; an export holds prices in these only. Empty means any'
    ),
  currencies_from: settingSourceSchema.describe(
    '`catalog` when the channel follows the currencies of its catalog, `channel` when it has its own'
  ),
  attribute_mappings: z
    .array(channelAttributeMappingSchema)
    .describe(
      "The channel's own field names and values for attributes; unmapped attributes keep their id"
    ),
  templates: z.array(channelTemplateSchema).describe('Fields composed from attribute values'),
  content_generation: contentGenerationSchema.nullable().default(null),
  paused: z
    .object({
      at: z.string(),
      by: z
        .object({ id: z.string(), name: z.string() })
        .nullable()
        .describe('Null when the user is gone')
    })
    .nullable()
    .describe('Since when the channel sends nothing to its delivery targets; null when it does')
});

export const exportedEntitySchema = z.object({
  entity_id: z.string(),
  level: z.number().int().describe('The depth of the entity in its variant tree'),
  values: z
    .record(z.string(), z.unknown())
    .describe(
      'Values shaped for the channel by the channel field name, or by attribute code when unmapped, and the templated fields. A dot in a code becomes `_`, and a code that is already the name of something else gets a number, such as `color_2`. A link to a record is an object with its `id`, `name` and primary `identifier`, and one to an asset an object with its `id` and, when it is an image with a public link, `url`. Links to records you cannot see are left out'
    ),
  category: z
    .object({
      tree_code: z.string(),
      source: taxonomySourceSchema,
      external_id: z.string(),
      path: z.array(z.string())
    })
    .optional()
    .describe(
      "The record's category in the imported taxonomy the channel classifies by, when it has one"
    ),
  navigation_categories: z
    .array(
      z.object({
        tree_code: z.string(),
        code: z.string(),
        path: z.array(z.string())
      })
    )
    .optional()
    .describe(
      "The record's places in the navigation trees of the channel, set on the record or mapped from its categories, when it has any"
    )
});

const workspaceParam = z.object({ workspace: z.string() });
export const channelCodeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);
const syndicationLevel = z.number().int().nonnegative().nullable();
const localeCodes = z
  .array(z.string().min(1))
  .nullable()
  .optional()
  .describe('The own locales of the channel; null follows those of its catalog');
const currencyCodes = z
  .array(currencyCodeSchema)
  .nullable()
  .optional()
  .describe('The own currencies of the channel; null follows those of its catalog');
const criteriaInput = criteriaInputSchema
  .nullable()
  .describe('The conditions of all record types that have any; null to send the whole catalog');
const attributeMappings = z.array(channelAttributeMappingInputSchema);
const templates = z.array(channelTemplateSchema).max(50);
const ok = z.object({ ok: z.boolean() });
const channelParams = workspaceParam.extend({ channel: z.string() });

export const channelCriteriaPreviewSchema = catalogRulePreviewSchema
  .omit({ joins: true, leaves: true, total: true })
  .extend({
    in_catalog: z
      .number()
      .int()
      .describe(
        'Records in the catalog of the types that have conditions, variants included, without archived ones'
      ),
    matching: z.number().int().describe('Of those, records of products that match'),
    products: z.number().int().describe('The products that match, archived ones included')
  });
export type ChannelCriteriaPreview = z.infer<typeof channelCriteriaPreviewSchema>;

/** How many records the preview of a field shows. */
export const FIELD_PREVIEW_RECORDS = 3;

export const channelFieldSampleSchema = z.object({
  entity_id: z.string(),
  title: z.string().nullable().describe('The title of the record, or its primary identifier'),
  value: z
    .unknown()
    .describe('What the field holds, with links as in a CSV file; null when it has nothing'),
  size: z
    .number()
    .int()
    .nullable()
    .describe(
      'For a template: the length of the text before it is cut, in the unit of its limit, or else in characters'
    )
});
export type ChannelFieldSample = z.infer<typeof channelFieldSampleSchema>;

/** Anyone signed in can read; changes require an administrator. */
export const channelsContract = {
  channels: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/channels' })
      .input(workspaceParam)
      .output(z.array(channelSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels',
        successStatus: 201,
        description:
          'Locales and currencies that are left out follow the catalog of the channel, if it has one'
      })
      .input(
        workspaceParam.extend({
          code: channelCodeSchema,
          label,
          catalog_code: z.string().min(1).nullable().default(null),
          criteria: criteriaInput.default(null),
          locale_codes: localeCodes,
          category_trees: z.array(channelTreeSchema).default([]),
          requires_category: z.boolean().default(false),
          syndication_level: syndicationLevel.default(null),
          currency_codes: currencyCodes,
          attribute_mappings: attributeMappings.default([]),
          templates: templates.default([]),
          content_generation: contentGenerationSchema.nullable().default(null)
        })
      )
      .output(channelSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/channels/{channel}',
        description:
          'The code is fixed. Fields left out are kept. A channel that leaves its catalog for none keeps the locales and currencies it followed as its own. A channel can only use category trees of its own catalog or of the workspace. An attribute can be mapped once, and a field name can be used once by a mapping or a template. Delivery targets follow a field that gets another name. Changed conditions apply at once, and what a target holds that the channel no longer sends is taken off it after its next delivery'
      })
      .input(
        channelParams.extend({
          label: label.optional(),
          catalog_code: z.string().min(1).nullable().optional(),
          criteria: criteriaInput.optional(),
          locale_codes: localeCodes,
          category_trees: z.array(channelTreeSchema).optional(),
          requires_category: z.boolean().optional(),
          syndication_level: syndicationLevel.optional(),
          currency_codes: currencyCodes,
          attribute_mappings: attributeMappings.optional(),
          templates: templates.optional(),
          content_generation: contentGenerationSchema.nullable().optional()
        })
      )
      .output(channelSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/channels/{channel}',
        description:
          'Only a channel that no requirement or value uses, and that is not the only channel of an asset link, can be deleted. Its category tree links go with it, and asset links limited to it and others keep the others'
      })
      .input(channelParams)
      .output(ok),
    previewCriteria: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channel-criteria-preview',
        description:
          'How many records of a catalog conditions of a channel match now. Counts only what the ' +
          'caller can view'
      })
      .input(
        workspaceParam.extend({
          catalog_code: z
            .string()
            .min(1)
            .nullable()
            .describe('The catalog of the channel; null for the whole workspace'),
          criteria: criteriaInputSchema
        })
      )
      .output(channelCriteriaPreviewSchema),
    previewField: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/field-preview',
        description:
          'What a field of the channel would hold, before it is saved, for a few records that the channel sends. Records with a value come first. Give either a mapping or a template. Only records and values the caller can view are used'
      })
      .input(
        channelParams
          .extend({
            locale: z.string().min(1).default('*').describe('`*` for no locale'),
            replaces: z
              .string()
              .nullable()
              .default(null)
              .describe('The name of the saved field that is being changed; null for a new one'),
            mapping: channelAttributeMappingSchema
              .omit({ target_field: true, passport_access: true })
              .optional(),
            template: channelTemplateSchema.omit({ target_field: true }).optional()
          })
          .refine(({ mapping, template }) => (mapping === undefined) !== (template === undefined), {
            message: 'Give either mapping or template'
          })
      )
      .output(z.array(channelFieldSampleSchema).max(FIELD_PREVIEW_RECORDS)),
    problems: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/problems',
        description:
          'The conditions of the channel that cannot be used. It then goes on sending the products ' +
          'of their type that matched last'
      })
      .input(channelParams)
      .output(z.array(catalogProblemSchema)),
    pause: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/pause',
        description:
          'Has nothing sent to the delivery targets of the channel until it is resumed: no deliveries, updates of price and stock, releases, rollbacks or removals of archived records. A delivery that is running finishes. Does nothing when the channel is paused already'
      })
      .input(channelParams)
      .output(channelSchema),
    resume: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/resume',
        description:
          'Sends what was held back while the channel was paused. Live data is sent once, as it is now. Does nothing when the channel is not paused'
      })
      .input(channelParams)
      .output(channelSchema),
    export: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/export',
        description:
          'Exports records the caller can see from the catalog assigned to the channel, or from the workspace if the channel has no catalog. Each record uses its effective catalog membership. One entry per entity at the level the channel syndicates, with inherited values flattened in. A branch shorter than that level is exported at its last level. Values are keyed by the channel field name of the attribute, or by its code when it has none, prices are limited to the channel currencies, measurements are converted to the channel units, values are replaced as the value maps say, and templated fields are filled in. A channel with conditions leaves out the products that do not meet them, and one that requires a category leaves out the records without one'
      })
      .input(channelParams.extend({ locale: z.string().min(1).default('') }))
      .output(z.array(exportedEntitySchema)),
    structuredData: oc
      .meta(access({ capability: 'data.view', entity: ['id'], locale: 'locale' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/products/{id}/structured-data',
        description:
          'Returns Schema.org JSON-LD for a root product, using the channel mappings and templates, locale, currencies and syndication level. A product with exported variants is a ProductGroup. Map the name field for the root and all exported records. Only records and values within the caller’s reach are used'
      })
      .input(channelParams.extend({ id: z.string(), locale: z.string().min(1).default('*') }))
      .output(structuredDataSchema)
  }
};

export type Channel = z.infer<typeof channelSchema>;
export type ChannelAttributeMapping = z.infer<typeof channelAttributeMappingSchema>;
export type ChannelTemplate = z.infer<typeof channelTemplateSchema>;

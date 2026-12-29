import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { isUnitInFamily, measurementFamilyNames } from './measurementUnits';
import { isValidPattern, textFormats } from './validation';
import { policyOriginSchema, sourcesSchema } from './attributeOwnership';
import { modelLabelsInputSchema, modelLabelsSchema } from './modelLabels';

/** Codes are permanent, so keep them simple and portable. */
const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );

const dotted = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

/** The code of an attribute or group, which is `<plugin>.<code>` when a plugin added it. */
const namespacedCodeSchema = z
  .string()
  .max(129)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/);

/** A type that a plugin provides. `abort` keeps its errors out of those of the core types. */
const pluginTypeSchema = z
  .string()
  .regex(dotted, { abort: true, error: 'Not an attribute type' }) as unknown as z.ZodType<
  `${string}.${string}`,
  `${string}.${string}`
>;

/** The settings of a plugin's type are checked against its own schema by the server. */
const pluginConfigSchema = z.record(z.string(), z.unknown());

const optionSchema = z.object({
  code: codeSchema,
  label: z.string().min(1).max(200),
  retired: z.boolean().default(false)
});

const optionsSchema = z
  .array(optionSchema)
  .superRefine((options, ctx) => {
    const seen = new Set<string>();
    for (const [index, option] of options.entries()) {
      if (seen.has(option.code)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'code'],
          message: `Duplicate option code '${option.code}'`
        });
      }
      seen.add(option.code);
    }
  })
  .describe('Option codes cannot be removed once added, only retired');

/** Whether breaking a rule refuses the value (the default) or only flags the record. */
const severitySchema = z
  .enum(['error', 'warning'])
  .optional()
  .describe('A warning lets the value be saved and flags the record instead of refusing it');

const lengthRange = (config: {
  min_length?: number | undefined;
  max_length?: number | undefined;
}) =>
  config.min_length === undefined ||
  config.max_length === undefined ||
  config.min_length <= config.max_length;

const textConfigSchema = z
  .object({
    min_length: z.number().int().min(1).optional(),
    max_length: z.number().int().min(1).optional(),
    pattern: z
      .string()
      .max(500)
      .refine(isValidPattern, 'Not a valid regular expression')
      .optional(),
    pattern_message: z.string().max(200).optional(),
    format: z.enum(textFormats).optional(),
    unique: z.boolean().optional().describe('No other record may hold the same value'),
    severity: severitySchema
  })
  .refine(lengthRange, {
    path: ['min_length'],
    message: 'min_length must not be greater than max_length'
  });

const richTextConfigSchema = z
  .object({
    min_length: z.number().int().min(1).optional(),
    max_length: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Counts the characters a reader sees, not markup'),
    severity: severitySchema
  })
  .refine(lengthRange, {
    path: ['min_length'],
    message: 'min_length must not be greater than max_length'
  });
const emptyConfigSchema = z.object({});

const numberConfigSchema = z
  .object({
    decimals: z.number().int().min(0).max(10).default(0),
    min: z.number().optional(),
    max: z.number().optional(),
    unique: z.boolean().optional().describe('No other record may hold the same value'),
    severity: severitySchema
  })
  .refine(
    config => config.min === undefined || config.max === undefined || config.min <= config.max,
    {
      path: ['min'],
      message: 'min must not be greater than max'
    }
  );

const measurementConfigSchema = z
  .object({
    family: z.enum(measurementFamilyNames),
    default_unit: z.string(),
    min: z.number().optional(),
    max: z.number().optional(),
    decimals: z.number().int().min(0).max(10).optional(),
    severity: severitySchema
  })
  .refine(config => isUnitInFamily(config.family, config.default_unit), {
    path: ['default_unit'],
    message: 'The default unit must belong to the unit family'
  })
  .refine(
    config => config.min === undefined || config.max === undefined || config.min <= config.max,
    { path: ['min'], message: 'min must not be greater than max' }
  );

const selectConfigSchema = z.object({ options: optionsSchema });

const multiSelectConfigSchema = z
  .object({
    options: optionsSchema,
    min_items: z.number().int().min(1).optional(),
    max_items: z.number().int().min(1).optional(),
    severity: severitySchema
  })
  .refine(
    config =>
      config.min_items === undefined ||
      config.max_items === undefined ||
      config.min_items <= config.max_items,
    {
      path: ['min_items'],
      message: 'min_items must not be greater than max_items'
    }
  );

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const dateConfigSchema = z
  .object({
    min: isoDate.optional(),
    max: isoDate.optional(),
    not_in_past: z.boolean().optional(),
    severity: severitySchema
  })
  .refine(
    config => config.min === undefined || config.max === undefined || config.min <= config.max,
    {
      path: ['min'],
      message: 'min must not be later than max'
    }
  );

const priceConfigSchema = z
  .object({
    currencies: z
      .array(z.string().regex(/^[A-Z]{3}$/, 'Use three-letter upper case currency codes'))
      .refine(list => new Set(list).size === list.length, 'Currencies must be unique')
      .optional()
      .describe('When set, only these currencies are accepted'),
    min: z.number().min(0).optional().describe('The lowest accepted amount, in every currency'),
    max: z.number().min(0).optional().describe('The highest accepted amount, in every currency'),
    severity: severitySchema
  })
  .refine(
    config => config.min === undefined || config.max === undefined || config.min <= config.max,
    {
      path: ['min'],
      message: 'min must not be greater than max'
    }
  );

export const tableColumnKinds = [
  'text',
  'integer',
  'decimal',
  'boolean',
  'select',
  'date'
] as const;

const tableColumnSchema = z
  .object({
    code: codeSchema,
    label: z.string().min(1).max(200),
    kind: z.enum(tableColumnKinds),
    required: z.boolean().default(false),
    unit: z.string().max(32).optional().describe('Shown next to decimal and integer columns'),
    min: z.number().optional().describe('Integer and decimal columns only'),
    max: z.number().optional().describe('Integer and decimal columns only'),
    max_length: z.number().int().min(1).optional().describe('Text columns only'),
    pattern: z
      .string()
      .max(500)
      .refine(isValidPattern, 'Not a valid regular expression')
      .optional()
      .describe('Text columns only'),
    options: optionsSchema.optional().describe('Required for select columns')
  })
  .superRefine((column, ctx) => {
    if (column.kind === 'select' && (column.options?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Select columns need at least one option'
      });
    }
    const numeric = column.kind === 'integer' || column.kind === 'decimal';
    if (!numeric && (column.min !== undefined || column.max !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['min'],
        message: 'Only integer and decimal columns have a range'
      });
    }
    if (column.min !== undefined && column.max !== undefined && column.min > column.max) {
      ctx.addIssue({
        code: 'custom',
        path: ['min'],
        message: 'min must not be greater than max'
      });
    }
    if (
      column.kind !== 'text' &&
      (column.pattern !== undefined || column.max_length !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['pattern'],
        message: 'Only text columns have a pattern or a length'
      });
    }
    if (column.kind !== 'select' && column.options !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Only select columns have options'
      });
    }
  });

const tableConfigSchema = z.object({
  columns: z
    .array(tableColumnSchema)
    .min(1)
    .superRefine((columns, ctx) => {
      const seen = new Set<string>();
      for (const [index, column] of columns.entries()) {
        if (seen.has(column.code)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'code'],
            message: `Duplicate column code '${column.code}'`
          });
        }
        seen.add(column.code);
      }
    })
    .describe('Column codes cannot change kind once the attribute is in use'),
  severity: severitySchema
});

const entityReferenceConfigSchema = z.object({
  entity_types: z
    .array(codeSchema.or(z.string().regex(dotted)))
    .min(1)
    .refine(list => new Set(list).size === list.length, 'Entity types must be unique')
    .describe('Codes of the entity types a value may point to'),
  multiple: z.boolean().default(false)
});

export const attributeTypes = [
  'text',
  'rich_text',
  'number',
  'measurement',
  'select',
  'multi_select',
  'boolean',
  'date',
  'price',
  'asset_reference',
  'table',
  'entity_reference'
] as const;

export type CoreAttributeType = (typeof attributeTypes)[number];

/** A core type, or `<plugin>.<code>` for one a plugin provides. */
export const attributeTypeSchema = z.union([z.enum(attributeTypes), pluginTypeSchema]);

export type AttributeType = z.infer<typeof attributeTypeSchema>;

/** The settings of each type; the type itself can never change. */
export const attributeConfigSchemas = {
  text: textConfigSchema,
  rich_text: richTextConfigSchema,
  number: numberConfigSchema,
  measurement: measurementConfigSchema,
  select: selectConfigSchema,
  multi_select: multiSelectConfigSchema,
  boolean: emptyConfigSchema,
  date: dateConfigSchema,
  price: priceConfigSchema,
  asset_reference: emptyConfigSchema,
  table: tableConfigSchema,
  entity_reference: entityReferenceConfigSchema
} as const satisfies Record<CoreAttributeType, z.ZodType>;

const coreVariants = <T extends z.ZodRawShape>(base: T) =>
  z.discriminatedUnion('type', [
    z.object({ ...base, type: z.literal('text'), config: textConfigSchema }),
    z.object({
      ...base,
      type: z.literal('rich_text'),
      config: richTextConfigSchema
    }),
    z.object({
      ...base,
      type: z.literal('number'),
      config: numberConfigSchema
    }),
    z.object({
      ...base,
      type: z.literal('measurement'),
      config: measurementConfigSchema
    }),
    z.object({
      ...base,
      type: z.literal('select'),
      config: selectConfigSchema
    }),
    z.object({
      ...base,
      type: z.literal('multi_select'),
      config: multiSelectConfigSchema
    }),
    z.object({
      ...base,
      type: z.literal('boolean'),
      config: emptyConfigSchema
    }),
    z.object({ ...base, type: z.literal('date'), config: dateConfigSchema }),
    z.object({ ...base, type: z.literal('price'), config: priceConfigSchema }),
    z.object({
      ...base,
      type: z.literal('asset_reference'),
      config: emptyConfigSchema
    }),
    z.object({ ...base, type: z.literal('table'), config: tableConfigSchema }),
    z.object({
      ...base,
      type: z.literal('entity_reference'),
      config: entityReferenceConfigSchema
    })
  ]);

const variants = <T extends z.ZodRawShape>(base: T) =>
  z.union([
    coreVariants(base),
    z.object({ ...base, type: pluginTypeSchema, config: pluginConfigSchema })
  ]);

const descriptionSchema = z.string().max(2000);

/** An attribute's own policy; null to inherit its group's, or the default. */
const ownSourcesSchema = sourcesSchema
  .nullable()
  .describe(
    'The sources that may write the attribute, highest precedence first, or null to inherit the ' +
      "policy of its group (or the default). The first owns it; when that is not 'ui' the " +
      'attribute is read-only in the UI'
  );

/** The policy a group gives the attributes in it that have none of their own. */
const groupSourcesSchema = sourcesSchema
  .nullable()
  .describe(
    'The policy members without their own inherit, highest precedence first; null for none. ' +
      'An attribute that inherits may be in only one group that sets a policy'
  );

/** Where an attribute or group is meant to be used. Only validation and the admin UI look at it. */
export const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('global') }),
  z.object({ kind: z.literal('entity_type'), id: z.string() }),
  z.object({ kind: z.literal('family'), id: z.string() }),
  z.object({ kind: z.literal('plugin'), id: z.string() })
]);

const attributeSchema = variants({
  id: z.string(),
  workspace: z.string(),
  code: namespacedCodeSchema,
  label: z.string(),
  labels: modelLabelsSchema,
  description: z.string(),
  group_ids: z.array(z.string()),
  scope: scopeSchema,
  localizable: z.boolean().describe('Values can differ per locale'),
  scopable: z.boolean().describe('Values can differ per channel'),
  key_attribute: z
    .boolean()
    .describe('Shown as a column in the list of records; the first one also names a record'),
  overridable: z
    .boolean()
    .describe(
      'A variant below the owning level may set its own value instead of the inherited one'
    ),
  sources: sourcesSchema.describe(
    'The policy that applies: the sources that may write the attribute, highest precedence first. ' +
      "Its own policy, otherwise its group's, otherwise the default. The first owns it; when that " +
      "is not 'ui' the attribute is read-only in the UI"
  ),
  own_sources: sourcesSchema
    .nullable()
    .describe("The attribute's own policy; null when it inherits its group's or the default"),
  sources_from: policyOriginSchema,
  sort_order: z.number().int(),
  archived: z.boolean(),
  created_at: z.string(),
  updated_at: z.string()
});

const createAttributeSchema = variants({
  code: codeSchema,
  label: z.string().min(1).max(200),
  labels: modelLabelsInputSchema.optional(),
  description: descriptionSchema.default(''),
  group_ids: z.array(z.string()).default([]),
  scope: scopeSchema.default({ kind: 'global' }),
  localizable: z.boolean().default(false),
  scopable: z.boolean().default(false),
  key_attribute: z.boolean().default(false),
  overridable: z.boolean().default(false),
  sources: ownSourcesSchema.default(null),
  sort_order: z.number().int().optional().describe('Defaults to the end of the list')
});

export const attributeMigrationProblemSchema = z.object({
  kind: z
    .enum(['blocked', 'misplaced_value', 'incompatible_value'])
    .describe(
      'blocked: the change cannot be made; misplaced_value: set for a locale or channel the attribute will no longer have; incompatible_value: cannot be converted to the new type'
    ),
  entity_id: z.string().optional(),
  locale: z.string().optional(),
  catalog: z.string().optional(),
  channel: z.string().optional(),
  source: z.string().optional(),
  message: z.string()
});

export const attributeMigrationReportSchema = z.object({
  value_count: z.number().int().describe('Values stored for the attribute'),
  convert_count: z.number().int().describe('Values that are kept, converted to the new type'),
  problems: z.array(attributeMigrationProblemSchema),
  blocking: z
    .boolean()
    .describe(
      'True when the change cannot be made as asked; values that cannot be kept can be discarded'
    )
});

const attributeGroupSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  code: namespacedCodeSchema,
  label: z.string(),
  labels: modelLabelsSchema,
  scope: scopeSchema,
  sort_order: z.number().int(),
  sources: groupSourcesSchema,
  created_at: z.string(),
  updated_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const attributeParams = workspaceParam.extend({ id: z.string() });

const migrationInput = attributeParams.extend({
  type: attributeTypeSchema.optional().describe('The new type; defaults to the current one'),
  config: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Replacement settings for the attribute. Required when the type changes. For an unchanged type, the same configuration rules as a regular update apply'
    ),
  localizable: z.boolean().optional(),
  scopable: z.boolean().optional()
});

/** Anyone signed in can read; changes require an administrator. */
export const attributesContract = {
  attributes: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/attributes' })
      .input(
        workspaceParam.extend({
          include_archived: z.enum(['true', 'false']).default('false'),
          include_local: z
            .enum(['true', 'false'])
            .default('false')
            .describe('Also list entity type and family scoped attributes'),
          q: z.string().optional().describe('Search code and label; finds local items too')
        })
      )
      .output(z.array(attributeSchema)),
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/attributes/{id}' })
      .input(attributeParams)
      .output(attributeSchema),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attributes',
        successStatus: 201
      })
      .input(z.intersection(workspaceParam, createAttributeSchema))
      .output(attributeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/attributes/{id}',
        description:
          'Updates the definition. Successful concurrent patches to different fields preserve both edits. When a locale or channel migration is confirmed, applies it in the same transaction as the definition changes'
      })
      .input(
        attributeParams.extend({
          label: z.string().min(1).max(200).optional(),
          labels: modelLabelsInputSchema.optional(),
          description: descriptionSchema.optional(),
          group_ids: z.array(z.string()).optional(),
          localizable: z.boolean().optional(),
          scopable: z.boolean().optional(),
          key_attribute: z.boolean().optional(),
          overridable: z.boolean().optional(),
          sources: ownSourcesSchema.optional(),
          sort_order: z.number().int().optional(),
          archived: z.boolean().optional(),
          config: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Replaces the settings; validated against the attribute type'),
          migration: z
            .object({
              discard_incompatible: z
                .boolean()
                .describe(
                  'Remove values that have a locale or channel the attribute will no longer have'
                )
            })
            .optional()
            .describe('Confirms the previewed change to the locale or channel settings')
        })
      )
      .output(attributeSchema),
    previewMigration: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attributes/{id}/preview-migration',
        description:
          'Reports what changing the type or the locale and channel settings would do to the stored values. Writes nothing'
      })
      .input(migrationInput)
      .output(attributeMigrationReportSchema),
    applyMigration: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attributes/{id}/apply-migration',
        description:
          'Changes the type or the locale and channel settings and converts the stored values in one transaction. Changes nothing when the preview is blocking, or when values cannot be kept and the caller did not ask to discard them'
      })
      .input(
        migrationInput.extend({
          discard_incompatible: z
            .boolean()
            .default(false)
            .describe('Remove the values that cannot be kept in the new form')
        })
      )
      .output(attributeMigrationReportSchema.extend({ applied: z.boolean() })),
    promote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attributes/{id}/promote'
      })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeSchema),
    demote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attributes/{id}/demote'
      })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeSchema)
  },
  attributeGroups: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/attribute-groups'
      })
      .input(
        workspaceParam.extend({
          include_local: z.enum(['true', 'false']).default('false'),
          q: z.string().optional()
        })
      )
      .output(z.array(attributeGroupSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attribute-groups',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label: z.string().min(1).max(200),
          labels: modelLabelsInputSchema.optional(),
          scope: scopeSchema.default({ kind: 'global' }),
          sort_order: z.number().int().optional(),
          sources: groupSourcesSchema.default(null)
        })
      )
      .output(attributeGroupSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/attribute-groups/{id}'
      })
      .input(
        attributeParams.extend({
          label: z.string().min(1).max(200).optional(),
          labels: modelLabelsInputSchema.optional(),
          sort_order: z.number().int().optional(),
          sources: groupSourcesSchema.optional()
        })
      )
      .output(attributeGroupSchema),
    reorderAttributes: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/attribute-groups/{id}/attribute-order',
        description:
          'Puts the attributes of the group in the given order. Attributes have one order in the workspace, so one that is in several groups moves in all of them; attributes outside the group keep their place'
      })
      .input(
        attributeParams.extend({
          attribute_ids: z
            .array(z.string())
            .describe('Every attribute of the group once, archived ones included')
        })
      )
      .output(z.object({ ok: z.boolean() })),
    promote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attribute-groups/{id}/promote'
      })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeGroupSchema),
    demote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/attribute-groups/{id}/demote'
      })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeGroupSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/attribute-groups/{id}'
      })
      .input(attributeParams)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type Attribute = z.infer<typeof attributeSchema>;
export type AttributeMigrationReport = z.infer<typeof attributeMigrationReportSchema>;
export type CreateAttribute = z.input<typeof createAttributeSchema>;
export type Scope = z.infer<typeof scopeSchema>;
export type AttributeGroup = z.infer<typeof attributeGroupSchema>;
export type AttributeOption = z.infer<typeof optionSchema>;

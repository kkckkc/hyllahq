import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { isUnitInFamily, measurementFamilyNames } from './measurementUnits';

/** Codes are permanent, so keep them simple and portable. */
const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );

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

const textConfigSchema = z.object({ max_length: z.number().int().min(1).optional() });
const emptyConfigSchema = z.object({});

const numberConfigSchema = z
  .object({
    decimals: z.number().int().min(0).max(10).default(0),
    min: z.number().optional(),
    max: z.number().optional()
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
    default_unit: z.string()
  })
  .refine(config => isUnitInFamily(config.family, config.default_unit), {
    path: ['default_unit'],
    message: 'The default unit must belong to the unit family'
  });

const selectConfigSchema = z.object({ options: optionsSchema });

const priceConfigSchema = z.object({
  currencies: z
    .array(z.string().regex(/^[A-Z]{3}$/, 'Use three-letter upper case currency codes'))
    .refine(list => new Set(list).size === list.length, 'Currencies must be unique')
    .optional()
    .describe('When set, only these currencies are accepted')
});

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
    .describe('Column codes cannot change kind once the attribute is in use')
});

const entityReferenceConfigSchema = z.object({
  entity_types: z
    .array(codeSchema.or(z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)))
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

export const attributeTypeSchema = z.enum(attributeTypes);

export type AttributeType = z.infer<typeof attributeTypeSchema>;

/** The settings of each type; the type itself can never change. */
export const attributeConfigSchemas = {
  text: textConfigSchema,
  rich_text: emptyConfigSchema,
  number: numberConfigSchema,
  measurement: measurementConfigSchema,
  select: selectConfigSchema,
  multi_select: selectConfigSchema,
  boolean: emptyConfigSchema,
  date: emptyConfigSchema,
  price: priceConfigSchema,
  asset_reference: emptyConfigSchema,
  table: tableConfigSchema,
  entity_reference: entityReferenceConfigSchema
} as const satisfies Record<AttributeType, z.ZodType>;

const variants = <T extends z.ZodRawShape>(base: T) =>
  z.discriminatedUnion('type', [
    z.object({ ...base, type: z.literal('text'), config: textConfigSchema }),
    z.object({ ...base, type: z.literal('rich_text'), config: emptyConfigSchema }),
    z.object({ ...base, type: z.literal('number'), config: numberConfigSchema }),
    z.object({ ...base, type: z.literal('measurement'), config: measurementConfigSchema }),
    z.object({ ...base, type: z.literal('select'), config: selectConfigSchema }),
    z.object({ ...base, type: z.literal('multi_select'), config: selectConfigSchema }),
    z.object({ ...base, type: z.literal('boolean'), config: emptyConfigSchema }),
    z.object({ ...base, type: z.literal('date'), config: emptyConfigSchema }),
    z.object({ ...base, type: z.literal('price'), config: priceConfigSchema }),
    z.object({ ...base, type: z.literal('asset_reference'), config: emptyConfigSchema }),
    z.object({ ...base, type: z.literal('table'), config: tableConfigSchema }),
    z.object({
      ...base,
      type: z.literal('entity_reference'),
      config: entityReferenceConfigSchema
    })
  ]);

const descriptionSchema = z.string().max(2000);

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
  code: codeSchema,
  label: z.string(),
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
  sort_order: z.number().int(),
  archived: z.boolean(),
  created_at: z.string(),
  updated_at: z.string()
});

const createAttributeSchema = variants({
  code: codeSchema,
  label: z.string().min(1).max(200),
  description: descriptionSchema.default(''),
  group_ids: z.array(z.string()).default([]),
  scope: scopeSchema.default({ kind: 'global' }),
  localizable: z.boolean().default(false),
  scopable: z.boolean().default(false),
  key_attribute: z.boolean().default(false),
  overridable: z.boolean().default(false),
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
  code: codeSchema,
  label: z.string(),
  scope: scopeSchema,
  sort_order: z.number().int(),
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
    .describe('The settings of the new type; required when the type changes'),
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
      .route({ method: 'POST', path: '/workspaces/{workspace}/attributes', successStatus: 201 })
      .input(z.intersection(workspaceParam, createAttributeSchema))
      .output(attributeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/attributes/{id}' })
      .input(
        attributeParams.extend({
          label: z.string().min(1).max(200).optional(),
          description: descriptionSchema.optional(),
          group_ids: z.array(z.string()).optional(),
          localizable: z.boolean().optional(),
          scopable: z.boolean().optional(),
          key_attribute: z.boolean().optional(),
          overridable: z.boolean().optional(),
          sort_order: z.number().int().optional(),
          archived: z.boolean().optional(),
          config: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Replaces the settings; validated against the attribute type')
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
      .route({ method: 'POST', path: '/workspaces/{workspace}/attributes/{id}/promote' })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeSchema),
    demote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/attributes/{id}/demote' })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeSchema)
  },
  attributeGroups: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/attribute-groups' })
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
          scope: scopeSchema.default({ kind: 'global' }),
          sort_order: z.number().int().optional()
        })
      )
      .output(attributeGroupSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/attribute-groups/{id}' })
      .input(
        attributeParams.extend({
          label: z.string().min(1).max(200).optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(attributeGroupSchema),
    promote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/attribute-groups/{id}/promote' })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeGroupSchema),
    demote: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/attribute-groups/{id}/demote' })
      .input(attributeParams.extend({ to: scopeSchema }))
      .output(attributeGroupSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/attribute-groups/{id}' })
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

import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { scopeSchema } from './valuesContract';

export const RULES_APPLY_JOB_TYPE = 'rules.apply';

export const ruleKinds = ['default', 'copy', 'derive'] as const;
export type RuleKind = (typeof ruleKinds)[number];

export const ruleModes = ['fill_empty', 'keep_in_sync'] as const;
export type RuleMode = (typeof ruleModes)[number];

/** Rules write as `rule:<code>`; the codes of plugin rules have a dot, so the two never clash. */
export const ruleCodeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'Use lower case letters, digits and _, starting with a letter')
  .max(48);

const scopeList = z
  .array(scopeSchema)
  .min(1)
  .max(100)
  .refine(codes => new Set(codes).size === codes.length, 'List each code once');

export const ruleTargetSchema = z.object({
  attribute_id: z.string(),
  locales: scopeList.describe("The locales written, or ['*'] for an attribute without locales"),
  channels: scopeList.describe("The channels written, or ['*'] for an attribute without channels")
});

export const ruleFromSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  channel: scopeSchema
});

const modeSchema = z
  .enum(ruleModes)
  .describe(
    'fill_empty writes only where no other source has a value; keep_in_sync writes whenever the ' +
      'input changes, under the precedence of the attribute'
  );

export const ruleActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('default'),
    value: z.unknown().describe('The value set where there is none')
  }),
  z.object({ kind: z.literal('copy'), from: ruleFromSchema, mode: modeSchema }),
  z.object({
    kind: z.literal('derive'),
    template: z
      .string()
      .min(1)
      .max(2000)
      .describe('Text with `{attribute_code}` placeholders; `[ … ]` is left out when empty'),
    mode: modeSchema
  })
]);

const ruleSettings = {
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  family_ids: z.array(z.string()).max(100).describe('Empty for every family of the entity type'),
  target: ruleTargetSchema,
  action: ruleActionSchema
};

export const ruleInputSchema = z.object(ruleSettings);

export const ruleSchema = z.object({
  id: z.string(),
  code: ruleCodeSchema,
  entity_type_id: z.string(),
  ...ruleSettings,
  problem: z
    .string()
    .nullable()
    .describe('Why the rule cannot be applied as it is, such as a removed locale')
});

const workspaceParam = z.object({ workspace: z.string() });
const ruleParam = workspaceParam.extend({ id: z.string() });

/** Anyone signed in can read; changes require schema.edit. */
export const rulesContract = {
  rules: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/rules' })
      .input(workspaceParam)
      .output(z.array(ruleSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules',
        description: 'Records that exist are updated by a background job'
      })
      .input(
        workspaceParam.extend({
          code: ruleCodeSchema,
          entity_type_id: z.string(),
          rule: ruleInputSchema
        })
      )
      .output(ruleSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/rules/{id}',
        description: 'Records that exist are updated by a background job'
      })
      .input(ruleParam.extend({ rule: ruleInputSchema }))
      .output(ruleSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/rules/{id}',
        description: 'The values the rule wrote are removed by a background job'
      })
      .input(ruleParam)
      .output(z.object({ success: z.literal(true) }))
  }
};

export type Rule = z.infer<typeof ruleSchema>;
export type RuleInput = z.infer<typeof ruleInputSchema>;
export type RuleAction = z.infer<typeof ruleActionSchema>;
export type RuleTarget = z.infer<typeof ruleTargetSchema>;

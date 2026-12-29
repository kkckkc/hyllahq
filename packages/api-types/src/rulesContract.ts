import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { type AttributeTest, filterTestsOf } from './attributeTypes/filterTests';
import {
  attributeConditionSchema,
  familyConditionSchema,
  MAX_CONTAINED_LENGTH,
  MAX_FILTER_CONDITIONS,
  recordFilterInputSchema
} from './recordFilter';
import {
  MAX_OLD_RULE_CONDITIONS,
  MAX_OLD_RULE_FAMILIES,
  ruleFormsAgree
} from './ruleFilterConversion';
import { MAX_FILTER_VALUES } from './recordBasics';
import {
  catalogsFit,
  checksOrActs,
  hasWholeActions,
  ruleActionsAgree
} from './ruleActionConversion';
import { templateLimitSchema } from './templateLimit';
import { provenanceSchema, scopeSchema } from './valuesContract';

export const RULES_APPLY_JOB_TYPE = 'rules.apply';

export const ruleKinds = ['default', 'copy', 'derive', 'calculate', 'map'] as const;
export type RuleKind = (typeof ruleKinds)[number];

export const ruleModes = ['fill_once', 'fill_empty', 'overwrite', 'keep_in_sync'] as const;
export type RuleMode = (typeof ruleModes)[number];

export const ruleOutputs = ['write', 'propose'] as const;
export type RuleOutput = (typeof ruleOutputs)[number];

/** When a rule runs over its records; saving one that runs on change also runs it */
export const ruleRunTimes = ['on_change', 'nightly', 'manual'] as const;
export type RuleRunTime = (typeof ruleRunTimes)[number];

/** When nightly rules start, as HH:mm in UTC */
export const NIGHTLY_RULES_TIME = '01:00';

export const ruleStatuses = ['draft', 'active', 'paused'] as const;
export type RuleStatus = (typeof ruleStatuses)[number];

export const RULE_CODE_MAX = 48;

/** Rules write as `rule:<code>`; the codes of plugin rules have a dot, so the two never clash. */
export const ruleCodeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'Use lower case letters, digits and _, starting with a letter')
  .max(RULE_CODE_MAX);

const scopeList = z
  .array(scopeSchema)
  .min(1)
  .max(100)
  .refine(codes => new Set(codes).size === codes.length, 'List each code once');

/** The most actions one rule can have */
export const MAX_RULE_ACTIONS = 20;

const scopesSchema = {
  locales: scopeList.describe(
    "The locales the rule runs for, or ['*'] when it writes no attribute with locales. Each is " +
      'where the conditions and inputs are read and the values are written; an attribute without ' +
      'locales is written once'
  ),
  channels: scopeList.describe(
    "The channels the rule runs for, as the locales, or ['*'] when it writes no attribute with " +
      'channels'
  )
};

const catalogsSchema = z
  .array(z.string().min(1).max(64))
  .max(100)
  .refine(codes => new Set(codes).size === codes.length, 'List each code once')
  .describe(
    "The catalogs the rule sets defaults for, in place of channels: `channels` is then ['*'], every " +
      'action is a default and every attribute one that varies by channel and catalog. Only records ' +
      'in a catalog get its value; one that leaves loses it. Empty for a rule that is not for catalogs'
  );

export const ruleFromSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema
    .optional()
    .describe('The one locale to copy from; left out, each locale written is copied from itself'),
  channel: scopeSchema
    .optional()
    .describe('The one channel to copy from; left out, each channel written is copied from itself')
});

/** The currency a calculation writes its price in */
export const ruleCurrencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Use a three-letter upper case currency code');

/** The most pairs the table of one action can have */
export const MAX_RULE_PAIRS = 500;

/** The table of a rule that looks values up, and what it writes for values that are not in it. */
export const rulePairFields = {
  pairs: z
    .array(
      z.object({
        from: z.unknown().describe('A value of the attribute read; one option of a multi-select'),
        to: z.unknown().describe('The value written for it')
      })
    )
    .min(1)
    .max(MAX_RULE_PAIRS)
    .describe(
      'Each value once. Texts are the same whatever their case and the spaces around them. A ' +
        'multi-select is looked up option by option, and can only write a multi-select, which gets ' +
        'all that is found'
    ),
  otherwise: z
    .unknown()
    .optional()
    .describe(
      'Written for a value without a pair. Left out, nothing is, and the value is reported. An ' +
        'empty value is never looked up'
    )
};

export const defaultValueFields = {
  value: z.unknown().optional().describe('The value set where there is none'),
  values: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'In place of `value`, for an attribute with locales: the value of each locale. Nothing is ' +
        'set in a locale of the rule that is left out'
    )
};

const modeSchema = z
  .enum(ruleModes)
  .describe(
    'What the rule may replace. fill_once writes only where no source has a value, and then leaves ' +
      'what it wrote as it is, also when the record stops matching; fill_empty writes only where no ' +
      'other source has a value, and keeps its own up to date; overwrite writes whenever what it ' +
      'reads changes and sets aside the values of sources that rank higher, such as those set by ' +
      'hand, and needs members.manage; keep_in_sync writes whenever what it reads changes, under ' +
      'the precedence of the attribute. A default always fills only what is empty'
  );

const outputSchema = z
  .enum(ruleOutputs)
  .describe(
    'What becomes of the values of the rule. write: they are written at once; propose: a ' +
      'background job proposes them, and what takes them back, in one change request for each ' +
      'record, and they are written as those of the rule once approved. Other rules read only ' +
      'what has been approved'
  );

const runsSchema = z
  .enum(ruleRunTimes)
  .describe(
    'When the rule runs. on_change: when something it reads changes, and on all records when it is ' +
      'saved; nightly: on all records every night; manual: on all records when someone runs it. ' +
      'Between its runs, a nightly or manual rule leaves its values as they are, also on records ' +
      'that no longer match, but one that fills what is empty gives way to another source at once. ' +
      'Saving it does not run it. A check is always on_change'
  );

/** The kinds of actions, each with these fields beside its own. */
const actionKinds = <Default extends z.ZodRawShape, Other extends z.ZodRawShape>(
  onDefault: Default,
  onOther: Other
) =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('default'),
      ...defaultValueFields,
      ...onDefault
    }),
    z.object({ kind: z.literal('copy'), from: ruleFromSchema, ...onOther }),
    z.object({
      kind: z.literal('derive'),
      template: z
        .string()
        .min(1)
        .max(2000)
        .describe(
          '`{code}` inserts the value of an attribute, `{code[0]}` one option of a multi-select (counted from 0), `{code[0].column}` one cell of a table and `{join(a, b[*].column, ", ")}` several values with a separator between them, without empty ones or duplicates. `[ ]` is left out when a value inside it is missing, and `\\` escapes these characters'
        ),
      limit: templateLimitSchema.optional(),
      ...onOther
    }),
    z.object({
      kind: z.literal('calculate'),
      formula: z
        .string()
        .min(1)
        .max(2000)
        .describe(
          'Arithmetic with `+ - * /`, parentheses, round, floor, ceil, abs, min and max; ' +
            '`{attribute_code}` reads a number or a measurement (in the unit of a measurement ' +
            'target of the same family, else its default unit), `{code:unit}` a measurement in ' +
            'that unit and `{code:EUR}` the amount of a price in that currency'
        ),
      currency: ruleCurrencySchema
        .optional()
        .describe(
          'The currency of the result, which is rounded to its decimals: needed when the target is ' +
            'a price, and not allowed otherwise. The price written holds this currency only'
        ),
      ...onOther
    }),
    z.object({
      kind: z.literal('map'),
      from: ruleFromSchema.describe('What is looked up in the table, read as what a copy reads'),
      ...rulePairFields,
      ...onOther
    })
  ]);

const writes = { attribute_id: z.string().describe('The attribute the action writes') };

export const ruleActionSchema = actionKinds(writes, writes);

const problemOfAction = {
  problem: z
    .string()
    .nullable()
    .describe('Why this action cannot be applied as it is; the others still are')
};
const ruleActionOutputSchema = actionKinds(
  { ...writes, ...problemOfAction },
  { ...writes, ...problemOfAction }
);

const actionsSchema = <Action extends z.ZodType>(action: Action) =>
  z
    .array(action)
    .max(MAX_RULE_ACTIONS)
    .describe(
      'What the rule writes, one attribute each: at least one, but none for a check. An action can read what those before it write, ' +
        'and not what those after it do'
    );

/** The one target of a rule from before it could have several actions. */
const oldTargetSchema = z.object({ attribute_id: z.string(), ...scopesSchema });
const oldActionSchema = actionKinds({}, { mode: modeSchema });

export const ruleSeverities = ['warning', 'blocking'] as const;
export type RuleSeverity = (typeof ruleSeverities)[number];

export const MAX_CHECK_MESSAGE = 500;

/** Types whose whole values a condition cannot compare: they are no single thing */
export const NON_EQUALS_TYPES: readonly string[] = ['price', 'rich_text', 'table'];

/**
 * The tests a condition of a rule can have. A rule compares whole values, so it can ask more types
 * to equal something than a search can.
 */
export const ruleTestsOf = (type: string, config?: unknown): readonly AttributeTest[] => {
  const tests = filterTestsOf(type, config);
  return tests.includes('equals') || NON_EQUALS_TYPES.includes(type)
    ? tests
    : ['equals', 'not_equals', ...tests];
};

/** What a rule can ask about: what else there is can depend on what rules write. */
export const ruleFilterSchema = z
  .object({
    match: z.enum(['all', 'any']).describe('Whether every condition must hold, or at least one'),
    conditions: z
      .array(z.union([attributeConditionSchema, familyConditionSchema]))
      .max(MAX_FILTER_CONDITIONS)
  })
  .describe(
    'Conditions on the attributes and family of a record that must hold for the rule to write; ' +
      'none applies to every record of the entity type. They are read at the locale and channel ' +
      'written, without fallbacks, so they name neither. A record that stops matching loses the ' +
      'value of the rule, at the next run if the rule is nightly or manual'
  );

export type RuleFilter = z.infer<typeof ruleFilterSchema>;

export const ruleFilterInputSchema = recordFilterInputSchema
  .superRefine(({ conditions }, context) => {
    for (const [index, condition] of conditions.entries()) {
      const refuse = (message: string) =>
        context.addIssue({ code: 'custom', message, path: ['conditions', index] });
      if (condition.field === 'attribute') {
        if (condition.locale !== undefined || condition.channel !== undefined) {
          refuse('A rule reads its conditions at the locale and channel it writes; leave them out');
        }
      } else if (condition.field !== 'family') {
        refuse('A rule can only ask about attributes and families');
      }
    }
  })
  // Anything else has been refused
  .transform(filter => filter as RuleFilter);

const severitySchema = z
  .enum(ruleSeverities)
  .describe(
    'What a record that fails gets in the channels of the rule. warning: it is only flagged; ' +
      'blocking: it is not ready, and is kept out of releases and rejected by deliveries, except ' +
      'for the price and stock updates of the fast path'
  );

const CHECK =
  'Makes the rule a check, which writes nothing and has no actions: records that meet ' +
  '`record_filter` must also meet `requirement`. It is about the records its `channels` are sent, ' +
  'and reads the values as they are sent them, with those of fallback locales. Its `locales` are ' +
  "where it is judged, or ['*'] when nothing it reads has locales. A rule that has been activated " +
  'does not change between a check and one that writes';

const checkMessage = z.string().trim().min(1).max(MAX_CHECK_MESSAGE);

export const ruleCheckSchema = z.object({
  requirement: ruleFilterSchema.describe(
    'What must hold; an empty value is not equal to or within anything'
  ),
  severity: severitySchema,
  message: checkMessage.describe('What is said about a record that fails')
});

export type RuleCheck = z.infer<typeof ruleCheckSchema>;

export const ruleCheckInputSchema = ruleCheckSchema.extend({
  requirement: ruleFilterInputSchema.refine(({ conditions }) => conditions.length > 0, {
    message: 'Give at least one condition that must hold'
  })
});

/** A condition in the form from before rules had a filter. */
const ruleConditionSchema = z.discriminatedUnion('operator', [
  z.object({
    operator: z.literal('equals'),
    attribute_id: z.string(),
    value: z.unknown().describe('The value the record must have')
  }),
  z.object({ operator: z.literal('is_empty'), attribute_id: z.string() }),
  z.object({ operator: z.literal('is_not_empty'), attribute_id: z.string() })
]);

const ruleName = z.string().trim().min(1).max(100);

const runningStatusSchema = z
  .enum(['active', 'paused'])
  .describe(
    'active: the rule writes, or proposes, when `runs` says; paused: it does nothing, and keeps the ' +
      'values it wrote'
  );

/** For `refine`: that a rule given both a status and `enabled` says the same with them. */
export const ruleStatusAgrees = ({
  status,
  enabled
}: {
  status?: RuleStatus | undefined;
  enabled?: boolean | undefined;
}) => status === undefined || enabled === undefined || (status === 'active') === enabled;

const oldForm = {
  family_ids: z
    .array(z.string())
    .max(MAX_OLD_RULE_FAMILIES)
    .optional()
    .describe('In the old form; empty for every family of the entity type')
    .meta({ deprecated: true }),
  conditions: z
    .array(ruleConditionSchema)
    .max(MAX_OLD_RULE_CONDITIONS)
    .optional()
    .describe('In the old form, beside `family_ids`; all must hold')
    .meta({ deprecated: true }),
  target: oldTargetSchema
    .optional()
    .describe('In the old form, for a rule with one action')
    .meta({ deprecated: true }),
  action: oldActionSchema
    .optional()
    .describe('In the old form, beside `target`')
    .meta({ deprecated: true })
};

export const ruleInputSchema = z
  .object({
    name: ruleName,
    status: runningStatusSchema.optional(),
    enabled: z
      .boolean()
      .optional()
      .describe(
        'In place of `status`: true is active; false pauses the rule and, if it was active, also ' +
          'removes its values'
      )
      .meta({ deprecated: true }),
    record_filter: ruleFilterInputSchema.optional(),
    locales: scopesSchema.locales.optional(),
    channels: scopesSchema.channels.optional(),
    catalogs: catalogsSchema
      .optional()
      .describe(
        "As on a rule. Left out, a new rule has none, and one that exists keeps its own while `channels` is ['*']"
      ),
    mode: modeSchema.optional(),
    actions: actionsSchema(ruleActionSchema).optional(),
    check: ruleCheckInputSchema.nullable().optional().describe(CHECK),
    output: outputSchema
      .optional()
      .describe('As on a rule. Left out, a new rule writes and one that exists stays as it is'),
    runs: runsSchema
      .optional()
      .describe(
        'As on a rule. Left out, a new rule runs on change and one that exists stays as it is'
      ),
    ...oldForm
  })
  .refine(rule => rule.status !== undefined || rule.enabled !== undefined, {
    message: 'Give status'
  })
  .refine(ruleStatusAgrees, { message: 'status and the deprecated enabled say different things' })
  .refine(rule => rule.record_filter !== undefined || rule.family_ids !== undefined, {
    message: 'Give record_filter'
  })
  .refine(ruleFormsAgree, {
    message: 'record_filter and the deprecated family_ids and conditions ask different things'
  })
  .refine(checksOrActs, {
    message: 'A check needs locales and the channels it is for, and has no actions'
  })
  .refine(({ check, runs = 'on_change' }) => !check || runs === 'on_change', {
    message: 'A check is always up to date, so it cannot be nightly or manual'
  })
  .refine(catalogsFit, {
    message: "A rule for catalogs has only defaults, no check, and ['*'] for its channels"
  })
  .refine(hasWholeActions, { message: 'Give locales, channels, mode and actions' })
  .refine(ruleActionsAgree, {
    message: 'actions and the deprecated target and action do different things'
  });

const draftText = z.string().max(2000).optional();

const ruleDraftActionSchema = z.object({
  kind: z.enum(ruleKinds),
  attribute_id: z.string().optional(),
  value: z.unknown().optional().describe('For a default'),
  values: defaultValueFields.values,
  from: z
    .object({
      attribute_id: z.string().optional(),
      locale: z.string().max(64).optional().describe("'' for one that is still to be chosen"),
      channel: z.string().max(64).optional().describe("'' for one that is still to be chosen")
    })
    .optional()
    .describe('For a copy or a table'),
  pairs: z
    .array(z.object({ from: z.unknown().optional(), to: z.unknown().optional() }))
    .max(MAX_RULE_PAIRS)
    .optional()
    .describe('For a table'),
  otherwise: rulePairFields.otherwise,
  template: draftText.describe('For a derived value'),
  limit: templateLimitSchema.optional(),
  formula: draftText.describe('For a calculation'),
  currency: z.string().max(10).optional()
});

const ruleDraftConditionSchema = z.object({
  field: z.enum(['attribute', 'family']).nullable().describe('Null until it is chosen'),
  attribute_id: z.string().optional(),
  op: z
    .enum([
      'any_of',
      'none_of',
      'equals',
      'not_equals',
      'range',
      'contains',
      'not_contains',
      'at_least',
      'at_most',
      'is_empty',
      'is_not_empty'
    ])
    .optional(),
  values: z.array(z.string()).max(MAX_FILTER_VALUES).optional(),
  value: z.unknown().optional(),
  min: z.string().optional(),
  max: z.string().optional(),
  text: z.string().max(MAX_CONTAINED_LENGTH).optional(),
  count: z.number().optional()
});

const draftScopes = z.array(scopeSchema).max(100);

const ruleDraftFilterSchema = z.object({
  match: z.enum(['all', 'any']),
  conditions: z.array(ruleDraftConditionSchema).max(MAX_FILTER_CONDITIONS)
});

/** A rule that is still being written: as a rule, but anything in it can be missing. */
export const ruleDraftSchema = z.object({
  name: ruleName,
  record_filter: ruleDraftFilterSchema,
  locales: draftScopes,
  channels: draftScopes,
  catalogs: catalogsSchema.optional().describe('As on a rule; none when it is left out'),
  mode: modeSchema,
  output: outputSchema,
  runs: runsSchema.optional().describe('As on a rule; on_change when it is left out'),
  actions: z.array(ruleDraftActionSchema).max(MAX_RULE_ACTIONS),
  check: z
    .object({
      requirement: ruleDraftFilterSchema,
      severity: severitySchema,
      message: z.string().max(MAX_CHECK_MESSAGE)
    })
    .nullable()
    .optional()
    .describe('For a draft of a check')
});

export type RuleDraft = z.infer<typeof ruleDraftSchema>;

const rulePersonSchema = z.object({ id: z.string(), name: z.string() });

export const ruleSchema = z.object({
  id: z.string(),
  code: ruleCodeSchema,
  entity_type_id: z.string(),
  name: ruleName,
  status: z
    .enum(ruleStatuses)
    .describe(
      'draft: not activated yet, so it never writes, and can be unfinished; active: it writes, or ' +
        'proposes, when `runs` says; paused: it does nothing, and keeps the values it wrote'
    ),
  enabled: z.boolean().describe('Whether the status is active').meta({ deprecated: true }),
  updated_at: z.string(),
  updated_by: rulePersonSchema
    .nullable()
    .describe('Who last changed the rule; null when that is not known'),
  draft: ruleDraftSchema
    .nullable()
    .describe(
      'All there is of a draft; the other fields have only what is finished in it. Null otherwise'
    ),
  record_filter: ruleFilterSchema,
  locales: z.array(scopeSchema).describe('As in the input; a draft can have none'),
  channels: z.array(scopeSchema).describe('As in the input; a draft can have none'),
  catalogs: catalogsSchema,
  mode: modeSchema,
  output: outputSchema,
  runs: runsSchema,
  actions: z
    .array(ruleActionOutputSchema)
    .describe('As in the input, with what is wrong with each; a check has none, and a draft can'),
  check: ruleCheckSchema
    .nullable()
    .describe(`${CHECK}. Null for one that writes, and for a draft of a check that is unfinished`),
  ...oldForm,
  problem: z
    .string()
    .nullable()
    .describe(
      'Why nothing of the rule can be applied as it is, such as a removed locale. When only some ' +
        'of its actions cannot, the reason is on those'
    )
});

const errorCode = z
  .string()
  .describe('missing_input, division_by_zero, invalid_result, no_pair or refused');

const rulePreviewChangeSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  channel: scopeSchema,
  catalog: scopeSchema,
  before: z.unknown().describe('The value shown before, or null'),
  after: z.unknown().describe('The value shown after, or null')
});

/** Why a rule that is for a record leaves a value of it as it is. */
export const skipReasons = [
  'has_value',
  'already_filled',
  'outranked',
  'inherited',
  'not_in_family',
  'no_result',
  'not_accepted'
] as const;
export type SkipReason = (typeof skipReasons)[number];

const skipReasonSchema = z
  .enum(skipReasons)
  .describe(
    'has_value: the rule fills only what is empty, and another source has a value; ' +
      'already_filled: the rule fills only once, and has; outranked: the ' +
      'value of another source takes precedence; inherited: the variant shows the value of its ' +
      'parent; not_in_family: the record has no such attribute; no_result: there was nothing to ' +
      'write, as for a missing input of a template; not_accepted: the value may not be written ' +
      'there, such as one that has to be unique'
  );

const placeSchema = z.object({
  locale: scopeSchema,
  channel: scopeSchema,
  catalog: scopeSchema
});

const restrictedSchema = z
  .boolean()
  .describe('Whether something was left out because it depends on values the user cannot read');

const rulePreviewSkipSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  channel: scopeSchema,
  catalog: scopeSchema,
  reason: skipReasonSchema,
  message: z.string().nullable().describe('More about the reason, if there is more to say'),
  provenance: provenanceSchema
    .nullable()
    .describe('Where the value that stood in the way came from, if one did')
});

export const rulePreviewSchema = z.object({
  problem: z
    .string()
    .nullable()
    .describe('Why the rule cannot be applied as it is; then no records are tried'),
  action_problems: z
    .array(
      z.object({
        action: z.number().int().describe('Its place among the actions, from 0'),
        message: z.string()
      })
    )
    .describe('The actions that cannot be applied as they are; the others are tried without them'),
  truncated: z
    .boolean()
    .describe('Whether the search for records that match the conditions stopped before the last'),
  restricted: restrictedSchema,
  records: z.array(
    z.object({
      entity_id: z.string(),
      name: z.string(),
      changes: z.array(rulePreviewChangeSchema).describe('The values the rule would change'),
      errors: z
        .array(
          z.object({
            attribute_id: z.string(),
            locale: scopeSchema,
            channel: scopeSchema,
            catalog: scopeSchema,
            code: errorCode,
            message: z.string()
          })
        )
        .describe('Where the rule could not write a value'),
      matches: z
        .boolean()
        .nullable()
        .describe(
          'Whether the record is in a catalog of the rule, if it is for catalogs, and meets the ' +
            'conditions in at least one of the locales, channels and catalogs; ' +
            'null when that depends on values the user cannot read'
        ),
      unmet: z
        .array(
          z.object({
            condition: z.number().int().describe('Its place among the conditions, from 0'),
            places: z.array(placeSchema).describe('Where it does not hold')
          })
        )
        .describe('The conditions that keep the rule from the record, where they do'),
      skipped: z
        .array(rulePreviewSkipSchema)
        .describe('The values the rule leaves as they are although the conditions are met'),
      failures: z
        .array(
          placeSchema.extend({
            conditions: z
              .array(z.number().int())
              .describe('The conditions of the requirement that do not hold, by place from 0'),
            live: z.boolean().describe('Whether a delivery target of the channel holds the record')
          })
        )
        .describe('For a check: where the record fails')
    })
  )
});

/** How many values without a pair one answer lists */
export const MAX_UNPAIRED = 200;

export const ruleTotalsSchema = z.object({
  problem: rulePreviewSchema.shape.problem,
  action_problems: rulePreviewSchema.shape.action_problems,
  restricted: restrictedSchema,
  total: z
    .number()
    .int()
    .describe('The records of the type the user can see, without archived ones'),
  done: z.number().int().describe('How many of them this answer is about'),
  next: z.string().nullable().describe('Give it as `after` to go on; null when all are done'),
  matched: z.number().int().describe('Records that meet the conditions'),
  set: z.number().int().describe('Values that would be set or changed'),
  removed: z.number().int().describe('Values that would be gone'),
  errors: z.number().int().describe('Values the rule could not work out'),
  unpaired: z
    .array(
      z.object({
        attribute_id: z.string().describe('The attribute that is not written'),
        value: z.unknown().describe('The value that is not in the table'),
        count: z.number().int().describe('How many times it was looked up')
      })
    )
    .describe(`Values that a table has no pair for, at most ${MAX_UNPAIRED} of them`),
  unpaired_truncated: z.boolean().describe('Whether there are more of those than are listed'),
  failing: z.number().int().describe('For a check: records that fail in at least one place'),
  failing_live: z
    .number()
    .int()
    .describe('For a check: those that a delivery target holds of a channel they fail for'),
  skipped: z.array(
    z.object({
      reason: skipReasonSchema,
      source: z
        .string()
        .nullable()
        .describe('The source of the value in the way, for has_value and outranked'),
      count: z.number().int()
    })
  )
});

/** How the last run of a rule over all records went. */
const ruleRunSchema = z.object({
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  at: z.string().describe('When it ended, or started while it has not'),
  failed: z
    .number()
    .int()
    .nullable()
    .describe('The records the rule had a problem with; null until the run has succeeded'),
  progress: z
    .object({
      total: z.number().int().nullable().describe('Null until the run has counted its records'),
      done: z.number().int()
    })
    .nullable()
    .describe('How many records an unfinished run has done; null once it has ended')
});

export const ruleActivitySchema = z.object({
  rule_id: z.string(),
  values: z.number().int().describe('How many values of the rule records hold'),
  last_run: ruleRunSchema
    .nullable()
    .describe(
      'The last run over all records, as when the rule is saved, at night or when someone runs it. ' +
        'That the rule follows a change to one record is not a run'
    )
});

export type RuleActivity = z.infer<typeof ruleActivitySchema>;

export const ruleRunErrorSchema = z.object({
  seq: z.number().int(),
  entity_id: z.string(),
  name: z.string().describe('A title the user can read, or else the id'),
  attribute_id: z.string().nullable(),
  locale: z.string().nullable(),
  channel: z.string().nullable(),
  catalog: z.string().nullable(),
  code: errorCode,
  message: z.string()
});

export type RuleRunError = z.infer<typeof ruleRunErrorSchema>;

export type RuleTotals = z.infer<typeof ruleTotalsSchema>;

export type RulePreview = z.infer<typeof rulePreviewSchema>;

/** Said on the procedures that refuse a rule that may overwrite everything */
const OVERWRITE_ACCESS = 'A rule with the mode overwrite also needs members.manage';

export const RULE_PREVIEW_SAMPLE = 10;

/** How many records a preview looks through for those that match the conditions */
export const RULE_PREVIEW_SCAN = 2000;

const workspaceParam = z.object({ workspace: z.string() });
const ruleParam = workspaceParam.extend({ id: z.string() });

const previewInput = workspaceParam.extend({
  entity_type_id: z.string(),
  rule: ruleInputSchema,
  id: z.string().optional().describe('The rule being edited, if any'),
  code: ruleCodeSchema.optional().describe('The code of a new rule, if it has one yet')
});

/** Anyone signed in can read; changes require schema.edit, and members.manage to overwrite. */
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
        description: `Records that exist are updated by a background job, unless the rule is nightly or manual. ${OVERWRITE_ACCESS}`
      })
      .input(
        workspaceParam.extend({
          code: ruleCodeSchema,
          entity_type_id: z.string(),
          rule: ruleInputSchema
        })
      )
      .output(ruleSchema),
    preview: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/preview',
        description:
          'Runs a rule that is not saved, or the changes to one, on some records and saves nothing. ' +
          OVERWRITE_ACCESS
      })
      .input(
        previewInput.extend({
          entity_ids: z
            .array(z.string())
            .max(20)
            .optional()
            .describe(
              `The records to try; by default the first ${RULE_PREVIEW_SAMPLE} the rule applies to, or that fail a check`
            )
        })
      )
      .output(rulePreviewSchema),
    previewTotals: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/preview/totals',
        description:
          'Counts what a rule that is not saved would do to all records, and saves nothing. Each ' +
          'answer is about some of the records: add them up, and ask again with `next` until it is null. ' +
          OVERWRITE_ACCESS
      })
      .input(
        previewInput.extend({
          after: z.string().optional().describe('The `next` of the answer before')
        })
      )
      .output(ruleTotalsSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/rules/{id}',
        description: `Records that exist are updated by a background job, unless the rule is nightly or manual. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam.extend({ rule: ruleInputSchema }))
      .output(ruleSchema),
    createDraft: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/drafts',
        description: `Saves a rule that can be unfinished. It writes nothing until it is activated with an update. ${OVERWRITE_ACCESS}`
      })
      .input(
        workspaceParam.extend({
          code: ruleCodeSchema,
          entity_type_id: z.string(),
          draft: ruleDraftSchema
        })
      )
      .output(ruleSchema),
    updateDraft: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/rules/{id}/draft',
        description: `Refused with 409 for a rule that is not a draft. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam.extend({ draft: ruleDraftSchema }))
      .output(ruleSchema),
    setStatus: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/{id}/status',
        description:
          'Pauses a rule, which keeps its values and withdraws its open proposals, or resumes it, ' +
          'which brings records in line in the background unless it is nightly or manual. Refused with 409 for a draft, which is ' +
          `activated with an update. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam.extend({ status: runningStatusSchema }))
      .output(ruleSchema),
    removeValues: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/{id}/remove-values',
        description:
          'Removes the values a paused rule wrote, by a background job. Refused with 409 for a rule ' +
          `that is not paused. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam)
      .output(z.object({ success: z.literal(true) })),
    run: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/rules/{id}/run',
        description:
          'Runs an active rule on all its records, by a background job that `activity` follows. ' +
          'Refused with 409 for one that is not active or that is running already, and with 400 for ' +
          `a check, or when nothing of the rule can be applied. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam)
      .output(z.object({ success: z.literal(true) })),
    activity: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/rules/activity' })
      .input(workspaceParam)
      .output(z.array(ruleActivitySchema)),
    runErrors: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/rules/{id}/run-errors',
        description:
          'What the last run could not work out, by record. The details of a run are removed after a while'
      })
      .input(
        ruleParam.extend({
          after: z.coerce
            .number()
            .int()
            .min(0)
            .default(0)
            .describe('The `next` of the page before'),
          limit: z.coerce.number().int().min(1).max(500).default(100)
        })
      )
      .output(
        z.object({
          items: z.array(ruleRunErrorSchema),
          next: z.number().int().nullable().describe('Pass as `after` for more'),
          restricted: restrictedSchema
        })
      ),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/rules/{id}',
        description: `The values the rule wrote are removed by a background job. ${OVERWRITE_ACCESS}`
      })
      .input(ruleParam)
      .output(z.object({ success: z.literal(true) }))
  }
};

export type Rule = z.infer<typeof ruleSchema>;
export type RuleInput = z.infer<typeof ruleInputSchema>;
export type RuleAction = z.infer<typeof ruleActionSchema>;
/** A condition in the form from before rules had a filter. */
export type OldRuleCondition = z.infer<typeof ruleConditionSchema>;
/** The action and target in the form from before rules could have several actions. */
export type OldRuleAction = z.infer<typeof oldActionSchema>;
export type OldRuleTarget = z.infer<typeof oldTargetSchema>;

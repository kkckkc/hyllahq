import { z } from 'zod';
import {
  entityStatusSchema,
  isSearchable,
  MAX_FILTER_VALUES,
  MIN_SEARCH_LENGTH,
  recordReadinessSchema
} from './recordBasics';
import { listingStatusSchema, signalKindSchema } from './signalsContract';

/** The most conditions of one filter. */
export const MAX_FILTER_CONDITIONS = 40;
/** The longest text a condition can look for in a value. */
export const MAX_CONTAINED_LENGTH = 200;

const ids = z.array(z.string()).min(1);

const place = {
  locale: z
    .string()
    .optional()
    .describe('The locale localised values are read in; any when left out'),
  channel: z
    .string()
    .optional()
    .describe('The channel whose values are read, those of its catalog included; any when left out')
};

const keyDescription =
  'Option codes, `true` or `false`, dates, ids or whole texts; a list matches by any of its entries';

/** A condition on an attribute, which `attribute` names in the way of the caller. */
export const attributeConditionOf = <Named extends z.ZodRawShape>(attribute: Named) => {
  const about = { field: z.literal('attribute'), ...attribute, ...place };
  return z.discriminatedUnion('op', [
    z.object({
      ...about,
      op: z.literal('any_of'),
      values: z
        .array(z.string())
        .max(MAX_FILTER_VALUES)
        .describe(`${keyDescription}. Without values it matches nothing`)
    }),
    z.object({
      ...about,
      op: z.literal('none_of'),
      values: ids.max(MAX_FILTER_VALUES).describe(keyDescription)
    }),
    z.object({
      ...about,
      op: z.literal(['equals', 'not_equals']),
      value: z.unknown().describe('A whole value, as the value API has it; a list has no order')
    }),
    z.object({
      ...about,
      op: z.literal('range'),
      min: z.coerce
        .string()
        .optional()
        .describe('At least this: a number, a measurement in its base unit, or a date'),
      max: z.coerce.string().optional().describe('At most this, as `min`')
    }),
    z.object({
      ...about,
      op: z.literal(['contains', 'not_contains']),
      text: z
        .string()
        .max(MAX_CONTAINED_LENGTH)
        .refine(text => isSearchable(text.trim()), {
          message: `Give at least ${MIN_SEARCH_LENGTH} characters`
        })
        .describe(
          `Part of the text, ignoring case; at least ${MIN_SEARCH_LENGTH} characters. Rich text is ` +
            'read without its markup'
        )
    }),
    z.object({
      ...about,
      op: z.literal('at_least'),
      count: z.number().int().min(1).describe('The number of values it has or more')
    }),
    z.object({
      ...about,
      op: z.literal('at_most'),
      count: z
        .number()
        .int()
        .min(0)
        .describe('The number of values it has or fewer, also when it has none')
    }),
    z.object({ ...about, op: z.literal(['is_empty', 'is_not_empty']) })
  ]);
};

export const attributeConditionSchema = attributeConditionOf({ attribute_id: z.string() });

export type AttributeCondition = z.infer<typeof attributeConditionSchema>;

const listOp = z.enum(['any_of', 'none_of']);
const limit = z.coerce.number();

export const familyConditionSchema = z.object({
  field: z.literal('family'),
  op: listOp,
  values: ids
});

export type FamilyCondition = z.infer<typeof familyConditionSchema>;

const statusCondition = z.object({
  field: z.literal('status'),
  op: listOp,
  values: z.array(entityStatusSchema).min(1)
});
const catalogCondition = z.object({ field: z.literal('catalog'), op: listOp, values: ids });
const channelCondition = z
  .object({ field: z.literal('channel'), channel: z.string() })
  .describe(
    "In the channel's catalog, which is every record when it has none, and meeting the conditions of the channel"
  );
const identifierCondition = z
  .object({
    field: z.literal('identifier'),
    op: z.enum(['is_empty', 'is_not_empty']),
    system: z.string()
  })
  .describe('Has an external identifier in the system, or none');
const textCondition = z
  .object({ field: z.literal('text'), text: z.string() })
  .describe(
    `In the id, external identifiers or text values; at least ${MIN_SEARCH_LENGTH} characters`
  );
const outdatedCondition = z
  .object({ field: z.literal('outdated'), locale: z.string() })
  .describe('Has an outdated translation into the locale');
const completenessCondition = z.object({
  field: z.literal('completeness'),
  channel: z.string(),
  locale: z.string().describe("'' for a channel without an enabled locale"),
  min: limit.int().min(0).max(100).optional(),
  max: limit.int().min(0).max(100).optional()
});
export const uncategorizedConditionSchema = z
  .object({ field: z.literal('uncategorized'), tree: z.string() })
  .describe('In no category of the tree');
export const readinessConditionSchema = z.object({
  field: z.literal('readiness'),
  channel: z.string(),
  locale: z.string().describe("'' for a channel without an enabled locale"),
  value: recordReadinessSchema
});
const signalCondition = z
  .object({
    field: z.literal('signal'),
    channel: z.string(),
    kind: signalKindSchema,
    locale: z.string().optional().describe("'' for one about the whole channel; any when left out"),
    statuses: z.array(listingStatusSchema).min(1).optional().describe('For `listing_status`'),
    min: limit.optional(),
    max: limit.optional()
  })
  .describe('By the latest value, of the record or a variant below it');

/** The conditions a smart category can have that name nothing by an id of one workspace. */
export const codedConditionSchemas = [
  statusCondition,
  catalogCondition,
  channelCondition,
  identifierCondition,
  textCondition,
  outdatedCondition,
  completenessCondition,
  signalCondition
] as const;

export const conditionSchema = z.union([
  attributeConditionSchema,
  z.discriminatedUnion('field', [
    familyConditionSchema,
    statusCondition,
    z
      .object({ field: z.literal('category'), op: listOp, values: ids })
      .describe('Placed in one of the categories or one below them'),
    uncategorizedConditionSchema,
    catalogCondition,
    channelCondition,
    identifierCondition,
    textCondition,
    outdatedCondition,
    completenessCondition,
    readinessConditionSchema,
    signalCondition
  ])
]);

export type Condition = z.infer<typeof conditionSchema>;

/** A filter as it is kept and returned. */
export const recordFilterSchema = z
  .object({
    match: z.enum(['all', 'any']).describe('Whether every condition must hold, or at least one'),
    conditions: z.array(conditionSchema).max(MAX_FILTER_CONDITIONS)
  })
  .describe(
    'Conditions on records; none matches every record. On a record with variants a condition ' +
      'holds when the record or a variant matches, and a negative one when none of them does. ' +
      'Where all must hold, conditions on a catalog or channel also limit which variants count'
  );

export type RecordFilter = z.infer<typeof recordFilterSchema>;

/** The filter without a search text that is too short to be searched for. */
export const searchableFilter = ({ match, conditions }: RecordFilter): RecordFilter => ({
  match,
  conditions: conditions.filter(one => one.field !== 'text' || isSearchable(one.text))
});

/** What is unfinished in a condition, so that it would narrow nothing or make no sense. */
const conditionProblem = (condition: Condition) => {
  switch (condition.field) {
    case 'text':
      return isSearchable(condition.text)
        ? null
        : `Search for at least ${MIN_SEARCH_LENGTH} characters`;
    case 'attribute':
      if (condition.op === 'range' && condition.min === undefined && condition.max === undefined) {
        return 'Give min or max';
      }
      return (condition.op === 'equals' || condition.op === 'not_equals') &&
        isEmptyValue(condition.value)
        ? 'Give a value; use is_empty for records without one'
        : null;
    case 'completeness':
      return condition.min === undefined && condition.max === undefined ? 'Give min or max' : null;
    case 'signal':
      if (condition.kind === 'listing_status') {
        return condition.statuses === undefined ? 'Give statuses' : null;
      }
      return condition.min === undefined && condition.max === undefined ? 'Give min or max' : null;
    default:
      return null;
  }
};

/** Whether a record has nothing at an attribute. False and 0 are values. */
export const isEmptyValue = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** A filter as it is given. */
export const recordFilterInputSchema = recordFilterSchema.superRefine(({ conditions }, context) => {
  for (const [index, condition] of conditions.entries()) {
    const message = conditionProblem(condition);
    if (message !== null) {
      context.addIssue({ code: 'custom', message, path: ['conditions', index] });
    }
  }
});

/** The filter in a query string, where typed values would otherwise all become text. */
export const recordFilterQuerySchema = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: 'custom', message: 'Expected a filter as JSON' });
      return z.NEVER;
    }
  })
  .pipe(recordFilterInputSchema)
  .optional()
  .describe(
    'A record filter as JSON: `{"match":"all","conditions":[…]}`, as the bodies of other calls ' +
      'take it. Not together with the deprecated parameters that narrow'
  );

const NEGATIVE_OPS: readonly unknown[] = [
  'none_of',
  'not_equals',
  'not_contains',
  'at_most',
  'is_empty'
];

/** Whether a condition holds when something is missing, and its opposite is what is looked up. */
export const isNegative = (condition: object) =>
  'op' in condition && NEGATIVE_OPS.includes(condition.op);

/** The channel whose values and catalog the filter is about, when there is exactly one. */
export const channelOf = ({ match, conditions }: RecordFilter) => {
  const channels = new Set(
    conditions.flatMap(one => (one.field === 'channel' ? [one.channel] : []))
  );
  return match === 'all' && channels.size === 1 ? [...channels][0] : undefined;
};

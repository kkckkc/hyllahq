import type { Attribute } from '@hyllahq/api-types/attributesContract';
import {
  type AttributeTest,
  facetKindOf,
  filterTestsOf
} from '@hyllahq/api-types/attributeTypes/filterTests';
import {
  type AttributeCondition,
  type Condition,
  recordFilterInputSchema
} from '@hyllahq/api-types/recordFilter';
import type { RecordReadiness } from '@hyllahq/api-types/recordBasics';
import type { SignalKind } from '@hyllahq/api-types/signalsContract';
import { changeFromDraft, type ValueDraft } from '../catalog/valueDraft';

/** What a condition can be about. */
export type ConditionField = Condition['field'];

export type ConditionTest = AttributeTest;

/** What a condition asks beside its test, by the names it has in a filter; it can be unfinished. */
export type Asked = {
  values?: readonly string[] | undefined;
  min?: string | number | undefined;
  max?: string | number | undefined;
  locale?: string | undefined;
  channel?: string | undefined;
  system?: string | undefined;
  text?: string | undefined;
  /** How many values there are at least or at most */
  count?: number | undefined;
  kind?: SignalKind | undefined;
  statuses?: readonly string[] | undefined;
  tree?: string | undefined;
  /** Whether a record is ready; what an attribute must equal is beside this */
  value?: RecordReadiness | undefined;
};

/** One condition as it is edited, whatever format it is kept in; it can still be unfinished. */
export type ConditionRow = {
  /** Tells the rows of the form apart */
  key: number;
  /** Null until it is chosen */
  field: ConditionField | null;
  /** Of a row about an attribute, also while it has no values yet */
  attributeId?: string;
  /** How it is tested, for a field that has more ways than one */
  test?: ConditionTest;
  asked: Asked;
  /** What the attribute must equal, once it is typed */
  value?: ValueDraft;
  /** What it must equal as it is kept, until then */
  kept?: unknown;
};

/** Something a row can be about, as it is offered. */
export type FieldChoice = { field: ConditionField; attributeId?: string; label: string };
export type FieldGroup = { label: string; choices: FieldChoice[] };

type Chosen = { field: ConditionField | null; attributeId?: string };

/** Tells the fields of a select apart, where an attribute is one of its own. */
export const fieldKey = ({ field, attributeId }: Chosen) =>
  attributeId === undefined ? (field ?? '') : `attribute:${attributeId}`;

export const nextKey = (rows: readonly ConditionRow[]) =>
  Math.max(-1, ...rows.map(row => row.key)) + 1;

/** Adds a row that is about nothing yet. */
export const withEmptyRow = (rows: readonly ConditionRow[]): ConditionRow[] => [
  ...rows,
  { key: nextKey(rows), field: null, asked: {} }
];

export const withoutRow = (rows: readonly ConditionRow[], key: number) =>
  rows.filter(row => row.key !== key);

export const replaceRow = (rows: readonly ConditionRow[], next: ConditionRow) =>
  rows.map(row => (row.key === next.key ? next : row));

const LISTS: readonly (ConditionTest | undefined)[] = ['any_of', 'none_of'];
const WHOLE: readonly (ConditionTest | undefined)[] = ['equals', 'not_equals'];
const PARTS: readonly (ConditionTest | undefined)[] = ['contains', 'not_contains'];
const COUNTS: readonly (ConditionTest | undefined)[] = ['at_least', 'at_most'];

/** The tests offered for what a row is about; none where there is only one way to ask. */
export const testsFor = (
  field: ConditionField | null,
  attribute?: Attribute
): readonly ConditionTest[] => {
  switch (field) {
    case 'status':
    case 'family':
    case 'catalog':
    case 'category':
      return ['any_of', 'none_of'];
    case 'identifier':
      return ['is_not_empty', 'is_empty'];
    case 'attribute': {
      if (!attribute) return [];
      const tests = filterTestsOf(attribute.type, attribute.config);
      // Yes or no is one value of a short list, so equalling it says nothing else
      if (attribute.type === 'boolean') return tests.filter(test => !WHOLE.includes(test));
      // Amounts and dates are mostly asked for within limits
      return facetKindOf(attribute.type) === 'range' && tests.includes('range')
        ? ['range', ...tests.filter(test => test !== 'range')]
        : tests;
    }
    default:
      return [];
  }
};

/** A row about something else, of which nothing is asked yet. */
export const rowAbout = (
  key: number,
  field: ConditionField,
  attribute?: Attribute
): ConditionRow => {
  const [test] = testsFor(field, attribute);
  return {
    key,
    field,
    ...(attribute === undefined ? {} : { attributeId: attribute.id }),
    ...(test === undefined ? {} : { test }),
    asked: {}
  };
};

/** Where completeness and readiness are always read, for what has a channel and locale itself. */
export type OwnScope = { channel: string; locale: string };

/** The row with what such a scope decides filled in, so that nobody has to choose it. */
export const withOwnScope = (row: ConditionRow, own: OwnScope | undefined): ConditionRow =>
  own === undefined ||
  own.channel === '' ||
  (row.field !== 'completeness' && row.field !== 'readiness')
    ? row
    : {
        ...row,
        asked: {
          ...row.asked,
          ...own,
          ...(row.field === 'readiness' ? { value: row.asked.value ?? 'ready' } : {})
        }
      };

/** Tests a row in another way, which keeps what both ways ask. */
export const withTest = (row: ConditionRow, test: ConditionTest): ConditionRow => {
  const { value, kept, ...rest } = row;
  const { values, text, count, min: _min, max: _max, ...place } = row.asked;
  const same = (tests: typeof LISTS) => tests.includes(row.test) && tests.includes(test);
  return {
    ...rest,
    test,
    asked: {
      ...(same(LISTS) ? { values } : {}),
      ...(same(PARTS) ? { text } : {}),
      ...(same(COUNTS) ? { count } : {}),
      ...place
    },
    ...(same(WHOLE) ? { value, kept } : {})
  };
};

/** The row of a condition. */
export const rowOf = (condition: Condition, key: number): ConditionRow => {
  const { field } = condition;
  if (field !== 'attribute') {
    const { op, ...asked } = { op: undefined, ...condition, field: undefined };
    return { key, field, ...(op === undefined ? {} : { test: op }), asked };
  }
  const { attribute_id, op, value, ...rest } = { value: undefined, ...condition };
  const { field: _, ...asked } = rest;
  return {
    key,
    field,
    attributeId: attribute_id,
    test: op,
    asked,
    ...(value === undefined ? {} : { kept: value })
  };
};

/** The whole value a row asks for; undefined while there is none. */
export const wholeValue = (
  { attributeId, value, kept }: ConditionRow,
  attributes: readonly Attribute[]
) => {
  if (value === undefined) return kept;
  const attribute = attributes.find(one => one.id === attributeId);
  const change = attribute && changeFromDraft(attribute, value);
  return change?.action === 'set' ? change.value : undefined;
};

/** The condition a row stands for, or null while it is unfinished and asks nothing. */
export const conditionOf = (
  row: ConditionRow,
  attributes: readonly Attribute[]
): Condition | null => {
  const { field, attributeId, test, asked } = row;
  if (field === null || (LISTS.includes(test) && !asked.values?.length)) return null;
  const parsed = recordFilterInputSchema.safeParse({
    match: 'all',
    conditions: [
      {
        ...asked,
        // An emptied limit is none
        min: asked.min === '' ? undefined : asked.min,
        max: asked.max === '' ? undefined : asked.max,
        text: asked.text?.trim(),
        field,
        ...(attributeId === undefined ? {} : { attribute_id: attributeId }),
        ...(test === undefined ? {} : { op: test }),
        ...(WHOLE.includes(test) ? { value: wholeValue(row, attributes) } : {})
      }
    ]
  });
  return parsed.data?.conditions[0] ?? null;
};

/** What a row about an attribute that is gone asks, to put in words. */
export const goneCondition = ({ attributeId = '', test, asked, kept }: ConditionRow) =>
  ({
    values: [],
    ...asked,
    field: 'attribute',
    attribute_id: attributeId,
    op: test,
    value: kept
  }) as unknown as AttributeCondition;

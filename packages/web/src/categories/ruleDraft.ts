import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
import {
  type Asked,
  type ConditionField,
  type ConditionRow,
  conditionOf,
  replaceRow,
  rowAbout,
  rowOf,
  withEmptyRow as addEmptyRow
} from '../criteria/conditionRows';

/** The criteria of a smart category as they are edited: a row for each condition. */
export type RuleDraft = {
  entityTypeId: string;
  appliesTo: 'records' | 'variants';
  match: 'all' | 'any';
  rows: ConditionRow[];
};

export const MAX_RULE_ROWS = MAX_FILTER_CONDITIONS;

export const newRuleDraft = (entityTypeId: string): RuleDraft => ({
  entityTypeId,
  appliesTo: 'records',
  match: 'all',
  rows: []
});

export const draftOf = ({
  entity_type_id,
  applies_to,
  record_filter
}: SmartCriteria): RuleDraft => ({
  entityTypeId: entity_type_id,
  appliesTo: applies_to ?? 'records',
  match: record_filter.match,
  rows: record_filter.conditions.map(rowOf)
});

/** The rows that ask something, each with its condition. */
export const finishedRows = (draft: RuleDraft, attributes: readonly Attribute[]) =>
  draft.rows.flatMap(row => {
    const condition = conditionOf(row, attributes);
    return condition === null ? [] : [{ row, condition }];
  });

/** Whether every row asks something, so that none is lost when the draft is saved. */
export const isFinished = (draft: RuleDraft, attributes: readonly Attribute[]) =>
  finishedRows(draft, attributes).length === draft.rows.length;

/** The criteria the draft stands for; rows that are unfinished are left out. */
export const criteriaOf = (draft: RuleDraft, attributes: readonly Attribute[]): SmartCriteria => ({
  entity_type_id: draft.entityTypeId,
  ...(draft.appliesTo === 'variants' ? { applies_to: 'variants' as const } : {}),
  record_filter: {
    match: draft.match,
    conditions: finishedRows(draft, attributes).map(one => one.condition)
  }
});

export const withEmptyRow = (draft: RuleDraft): RuleDraft => ({
  ...draft,
  rows: addEmptyRow(draft.rows)
});

/** Makes a row about something else, of which nothing is asked yet. */
export const withField = (
  draft: RuleDraft,
  key: number,
  field: ConditionField,
  attribute?: Attribute
): RuleDraft => ({ ...draft, rows: replaceRow(draft.rows, rowAbout(key, field, attribute)) });

/** Changes a row. */
export const withRow = (
  draft: RuleDraft,
  key: number,
  change: (row: ConditionRow) => ConditionRow
): RuleDraft => ({
  ...draft,
  rows: draft.rows.map(row => (row.key === key ? change(row) : row))
});

/** Changes what a row asks. */
export const withAsked = (draft: RuleDraft, key: number, change: Asked) =>
  withRow(draft, key, row => ({ ...row, asked: { ...row.asked, ...change } }));

/** Another record type has other families. */
export const withEntityType = (draft: RuleDraft, entityTypeId: string): RuleDraft => ({
  ...draft,
  entityTypeId,
  rows: draft.rows.filter(row => row.field !== 'family')
});

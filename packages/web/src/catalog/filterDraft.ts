import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import { sameFilter } from '@hyllahq/api-types/recordFilterConversion';
import { type ConditionRow, conditionOf, rowOf } from '../criteria/conditionRows';

/** A filter as it is edited: a row for each condition, some of which can be unfinished. */
export type FilterDraft = {
  match: RecordFilter['match'];
  rows: readonly ConditionRow[];
  /** What each row was made from, which it stands for until it is changed */
  made: ReadonlyMap<ConditionRow, Condition>;
};

export const draftOfFilter = ({ match, conditions }: RecordFilter): FilterDraft => {
  const made = new Map(
    conditions.map((condition, key) => [rowOf(condition, key), condition] as const)
  );
  return { match, rows: [...made.keys()], made };
};

/** The rows that ask something, each with its condition. */
export const finishedRows = ({ rows, made }: FilterDraft, attributes: readonly Attribute[]) =>
  rows.flatMap(row => {
    // The controls may not be able to say all that the condition did
    const condition = made.get(row) ?? conditionOf(row, attributes);
    return condition === null ? [] : [{ row, condition }];
  });

/** The filter the draft stands for; rows that are unfinished are left out. */
export const filterOfDraft = (
  draft: FilterDraft,
  attributes: readonly Attribute[]
): RecordFilter => ({
  match: draft.match,
  conditions: finishedRows(draft, attributes).map(one => one.condition)
});

/** Whether the filters are written the same, which an editor of them tells apart from asking it. */
export const isSameWritten = (a: RecordFilter, b: RecordFilter) =>
  a.match === b.match && sameFilter(a, b);

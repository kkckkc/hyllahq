import type { CategoryCriteria } from '@hyllahq/api-types/categoriesContract';
import type { RuleConditionOperator } from '@hyllahq/api-types/rulesContract';
import type { ValueDraft } from '../catalog/valueDraft';

/** What a condition can be about. */
export type ConditionField =
  | 'status'
  | 'families'
  | 'catalog'
  | 'text'
  | 'channel'
  | 'identifier'
  | 'attribute'
  | 'completeness'
  | 'outdated'
  | 'signal';

export type ConditionTest = RuleConditionOperator;

/** One condition as it is edited, whatever format it is kept in; it can still be unfinished. */
export type ConditionRow = {
  /** Tells the rows of the form apart */
  key: number;
  /** Null until it is chosen */
  field: ConditionField | null;
  /** Of a row about an attribute, also while it has no values yet */
  attributeId?: string;
  /** What is asked, as one criterion of a record search; not of a row with a test */
  criteria: CategoryCriteria;
  /** How the attribute is tested, where that can be chosen; left out it is by `criteria` */
  test?: ConditionTest;
  /** What the attribute must equal, as typed */
  value?: ValueDraft;
  /** What it must equal as it is kept, for an attribute that is gone and cannot be edited */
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
  { key: nextKey(rows), field: null, criteria: {} }
];

export const withoutRow = (rows: readonly ConditionRow[], key: number) =>
  rows.filter(row => row.key !== key);

export const replaceRow = (rows: readonly ConditionRow[], next: ConditionRow) =>
  rows.map(row => (row.key === next.key ? next : row));

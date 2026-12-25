import type { CategoryCriteria, CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { MAX_ANY_CRITERIA } from '@hyllahq/api-types/categoriesContract';
import { splitCriteria } from '@hyllahq/api-types/categoryRuleParts';
import { cleanRule } from './cleanRule';

/** What one row asks about. */
export type RowKind =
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

export type RuleRowDraft = {
  /** Tells the rows of the form apart */
  key: number;
  kind: RowKind;
  /** Of a row about an attribute, also while it has no values yet */
  attributeId?: string;
  /** One criterion, which can still be unfinished */
  criteria: CategoryCriteria;
};

/** The rule of a smart category as it is edited: a row for each criterion. */
export type RuleDraft = {
  entityTypeId: string;
  appliesTo: 'records' | 'variants';
  match: 'all' | 'any';
  rows: RuleRowDraft[];
};

export const MAX_RULE_ROWS = MAX_ANY_CRITERIA;

export const newRuleDraft = (entityTypeId: string): RuleDraft => ({
  entityTypeId,
  appliesTo: 'records',
  match: 'all',
  rows: []
});

const kindOf = (criteria: CategoryCriteria): RowKind | null => {
  if (criteria.attribute_filters !== undefined) return 'attribute';
  if (criteria.status !== undefined) return 'status';
  if (criteria.family_ids !== undefined) return 'families';
  if (criteria.catalog !== undefined) return 'catalog';
  if (criteria.q !== undefined) return 'text';
  if (criteria.channel !== undefined) return 'channel';
  if (criteria.identifier_system !== undefined) return 'identifier';
  if (criteria.outdated_locale !== undefined) return 'outdated';
  if (criteria.completeness_channel !== undefined) return 'completeness';
  if (criteria.signal_channel !== undefined) return 'signal';
  // Such as a locale without attributes, which narrows nothing
  return null;
};

export const draftOf = ({
  entity_type_id,
  applies_to,
  any_of,
  ...criteria
}: CategoryRule): RuleDraft => ({
  entityTypeId: entity_type_id,
  appliesTo: applies_to ?? 'records',
  match: any_of === undefined ? 'all' : 'any',
  rows: (any_of ?? splitCriteria(criteria)).flatMap((one, key) => {
    const kind = kindOf(one);
    const attributeId = one.attribute_filters?.[0]?.attribute_id;
    return kind === null
      ? []
      : [{ key, kind, ...(attributeId === undefined ? {} : { attributeId }), criteria: one }];
  })
});

/** What a row asks, or null while it is unfinished and asks nothing. */
export const criterionOf = ({ criteria }: RuleRowDraft): CategoryCriteria | null =>
  splitCriteria(cleanRule(criteria))[0] ?? null;

/** The rows that ask something, each with what it asks. */
export const finishedRows = (draft: RuleDraft) =>
  draft.rows.flatMap(row => {
    const criterion = criterionOf(row);
    return criterion === null ? [] : [{ row, criterion }];
  });

/** Criteria that must all match, as one search. */
export const mergeCriteria = (criteria: readonly CategoryCriteria[]): CategoryCriteria => {
  const attributes = criteria.flatMap(one => one.attribute_filters ?? []);
  return {
    ...Object.assign({}, ...criteria),
    ...(attributes.length === 0 ? {} : { attribute_filters: attributes })
  };
};

/** The rule the draft stands for; rows that are unfinished are left out. */
export const ruleOf = (draft: RuleDraft): CategoryRule => {
  const criteria = finishedRows(draft).map(one => one.criterion);
  return {
    entity_type_id: draft.entityTypeId,
    ...(draft.appliesTo === 'variants' ? { applies_to: 'variants' as const } : {}),
    ...(draft.match === 'any'
      ? criteria.length === 0
        ? {}
        : { any_of: criteria }
      : mergeCriteria(criteria))
  };
};

/**
 * Whether all rows can be asked for together: a search has one of each criterion but attributes,
 * and reads all of those in one locale.
 */
export const canMatchAll = ({ rows }: RuleDraft) => {
  const others = rows.filter(row => row.kind !== 'attribute').map(row => row.kind);
  const locales = rows.filter(row => row.kind === 'attribute').map(row => row.criteria.locale);
  return new Set(others).size === others.length && new Set(locales).size <= 1;
};

/** Whether a row about this can be added: where all must match, not what is there already. */
export const canAdd = (draft: RuleDraft, kind: RowKind, attributeId?: string) =>
  draft.rows.length < MAX_RULE_ROWS &&
  (draft.match === 'any' ||
    !draft.rows.some(row => row.kind === kind && row.attributeId === attributeId));

export const nextKey = ({ rows }: RuleDraft) => Math.max(-1, ...rows.map(row => row.key)) + 1;

/** Adds an empty row. */
export const withRow = (draft: RuleDraft, kind: RowKind, attributeId?: string): RuleDraft => {
  const locale =
    kind === 'attribute' && draft.match === 'all'
      ? draft.rows.find(row => row.kind === 'attribute')?.criteria.locale
      : undefined;
  return {
    ...draft,
    rows: [
      ...draft.rows,
      {
        key: nextKey(draft),
        kind,
        ...(attributeId === undefined ? {} : { attributeId }),
        criteria: locale === undefined ? {} : { locale }
      }
    ]
  };
};

export const withoutRow = (draft: RuleDraft, key: number): RuleDraft => ({
  ...draft,
  rows: draft.rows.filter(row => row.key !== key)
});

/** Changes a row. Where all must match, the attributes are read in one locale. */
export const withCriteria = (
  draft: RuleDraft,
  key: number,
  change: Partial<CategoryCriteria>
): RuleDraft => {
  const attribute = draft.rows.find(row => row.key === key)?.kind === 'attribute';
  const shared = attribute && draft.match === 'all' && 'locale' in change;
  return {
    ...draft,
    rows: draft.rows.map(row =>
      row.key === key
        ? { ...row, criteria: { ...row.criteria, ...change } }
        : shared && row.kind === 'attribute'
          ? { ...row, criteria: { ...row.criteria, locale: change.locale } }
          : row
    )
  };
};

/** Another record type has other families. */
export const withEntityType = (draft: RuleDraft, entityTypeId: string): RuleDraft => ({
  ...draft,
  entityTypeId,
  rows: draft.rows.filter(row => row.kind !== 'families')
});

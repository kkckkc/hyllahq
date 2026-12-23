import { type ContentScope, sharedScope } from '../contentScope';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { BulkActionInput } from '@hyllahq/api-types/bulkActionsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft, valueCell } from '../valueDraft';

/** Set value (all values or only empty ones) or find and replace. */
export type BulkActionType = 'set' | 'find_replace';

/** Where the change lands: the locale and content scope chosen in the header. */
export type BulkContext = {
  /** Undefined or empty while no locale is chosen, which find and replace takes as every locale */
  locale?: string | undefined;
  /** Undefined while no scope is chosen, which find and replace takes as everyone's values */
  scope?: ContentScope | undefined;
};

export type BulkDraft = {
  type: BulkActionType;
  /** For set value */
  attributeId: string;
  value: ValueDraft | null;
  /** Set only where no value shows yet, instead of replacing */
  onlyEmpty: boolean;
  includeOverrides: boolean;
  /** For find and replace; every text attribute when empty */
  findIn: string;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeValue: boolean;
};

export const emptyDraft = (): BulkDraft => ({
  type: 'set',
  attributeId: '',
  value: null,
  onlyEmpty: false,
  includeOverrides: false,
  findIn: '',
  find: '',
  replace: '',
  matchCase: false,
  wholeValue: false
});

export const isTextAttribute = (attribute: Attribute) =>
  attribute.type === 'text' || attribute.type === 'rich_text';

/** Whether records of the entity type can hold the attribute. */
export const appliesTo = (attribute: Attribute, entityTypeId: string) =>
  !attribute.archived &&
  (attribute.scope.kind !== 'entity_type' || attribute.scope.id === entityTypeId);

/** The value being given, as the input of the attribute holds it. */
export const valueDraftOf = (attribute: Attribute, draft: BulkDraft) =>
  draft.value ?? draftFromValue(attribute, undefined);

/** The values find and replace looks in: every one, the shared ones, a catalog's or a channel's. */
const scopeFilter = (scope: ContentScope | undefined) => {
  if (scope === undefined) return {};
  return scope.catalog === unscoped ? { channels: [scope.channel] } : { catalogs: [scope.catalog] };
};

/** The action the form describes, or null while something is missing. */
export const actionOf = (
  draft: BulkDraft,
  attributes: readonly Attribute[],
  { locale, scope }: BulkContext
): BulkActionInput | null => {
  if (draft.type === 'find_replace') {
    const ids = draft.findIn
      ? [draft.findIn]
      : attributes.filter(isTextAttribute).map(attribute => attribute.id);
    if (draft.find === '' || ids.length === 0) return null;
    return {
      type: 'find_replace',
      attribute_ids: ids,
      ...(locale ? { locales: [locale] } : {}),
      ...scopeFilter(scope),
      find: draft.find,
      replace: draft.replace,
      match_case: draft.matchCase,
      whole_value: draft.wholeValue
    };
  }
  const attribute = attributes.find(candidate => candidate.id === draft.attributeId);
  if (!attribute) return null;
  const change = changeFromDraft(attribute, valueDraftOf(attribute, draft));
  if (change.action === 'clear') return null;
  const cell = valueCell(attribute, locale || unscoped, scope ?? sharedScope);
  // A localized attribute needs a locale of its own
  if (attribute.localizable && cell.locale === '*') return null;
  const target = { attribute_id: attribute.id, ...cell, value: change.value };
  return !draft.onlyEmpty
    ? {
        type: 'set',
        ...target,
        include_overrides: attribute.overridable && draft.includeOverrides
      }
    : { type: 'fill_empty', ...target };
};

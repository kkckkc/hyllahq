import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { BulkActionInput } from '@hyllahq/api-types/bulkActionsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft, valueCell } from '../valueDraft';

export type BulkActionType = BulkActionInput['type'];

/** The choice of every locale or text attribute in find and replace. */
export const EVERY = 'every';

export type BulkDraft = {
  type: BulkActionType;
  /** For set value and fill empty */
  attributeId: string;
  value: ValueDraft | null;
  includeOverrides: boolean;
  /** For find and replace; every text attribute when empty */
  findIn: string;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeValue: boolean;
  /** A locale code, or `EVERY` for all locales */
  locale: string;
  /** A channel code, `*` for shared values, or undefined when no channel scope was chosen */
  channel: string | undefined;
};

export const emptyDraft = (locale: string, channel?: string): BulkDraft => ({
  type: 'set',
  attributeId: '',
  value: null,
  includeOverrides: false,
  findIn: '',
  find: '',
  replace: '',
  matchCase: false,
  wholeValue: false,
  locale,
  channel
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

/** The action the form describes, or null while something is missing. */
export const actionOf = (
  draft: BulkDraft,
  attributes: readonly Attribute[]
): BulkActionInput | null => {
  if (draft.type === 'find_replace') {
    const ids = draft.findIn
      ? [draft.findIn]
      : attributes.filter(isTextAttribute).map(attribute => attribute.id);
    if (draft.find === '' || ids.length === 0) return null;
    return {
      type: 'find_replace',
      attribute_ids: ids,
      ...(draft.locale === EVERY ? {} : { locales: [draft.locale] }),
      ...(draft.channel === undefined ? {} : { channels: [draft.channel] }),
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
  const cell = valueCell(
    attribute,
    draft.locale === EVERY ? unscoped : draft.locale,
    draft.channel ?? unscoped
  );
  // A localized attribute needs a locale of its own
  if (attribute.localizable && cell.locale === '*') return null;
  const target = { attribute_id: attribute.id, ...cell, value: change.value };
  return draft.type === 'set'
    ? {
        type: 'set',
        ...target,
        include_overrides: attribute.overridable && draft.includeOverrides
      }
    : { type: 'fill_empty', ...target };
};

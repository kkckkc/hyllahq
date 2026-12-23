import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { type ContentScope, sharedScope } from '../catalog/contentScope';
import { valueCell } from '../catalog/valueDraft';

/** What a new comment is about: a record, a variant of it, or a value on one of them. */
export type CommentTarget = {
  kind: 'record' | 'variant' | 'field';
  /** The record the thread is on; a variant for `variant` */
  entityId: string;
  /** Null unless the target is a field */
  attributeId: string | null;
  locale: string;
  catalog: string;
  channel: string;
};

export const recordTarget = (entityId: string): CommentTarget => ({
  kind: 'record',
  entityId,
  attributeId: null,
  locale: unscoped,
  ...sharedScope
});

/** The target a selection of the comments tab starts with: an attribute's value, or the record. */
export const targetFromSelection = (
  selection: string,
  entityId: string,
  attributes: readonly Attribute[],
  cellOf: (attribute: Attribute) => ContentScope & { locale: string }
): CommentTarget => {
  const attribute = attributes.find(candidate => candidate.id === selection);
  return attribute ? fieldTarget(entityId, attribute, cellOf(attribute)) : recordTarget(entityId);
};

/** A value of the attribute at the cell, with the locale and scope that the attribute has. */
export const fieldTarget = (
  entityId: string,
  attribute: Attribute,
  cell: ContentScope & { locale: string }
): CommentTarget => ({
  kind: 'field',
  entityId,
  attributeId: attribute.id,
  ...valueCell(attribute, cell.locale, cell)
});

/** Changes the kind of target; the record is kept, a field is dropped for a record or variant. */
export const withKind = (
  target: CommentTarget,
  kind: CommentTarget['kind'],
  field: CommentTarget | null
): CommentTarget => {
  if (kind === 'field') return field ?? target;
  return { ...recordTarget(target.entityId), kind };
};

/** Whether the target can be sent: a field needs its attribute, and a locale if it has one. */
export const isComplete = (target: CommentTarget, attributes: readonly Attribute[]) => {
  if (target.kind !== 'field') return true;
  const attribute = attributes.find(candidate => candidate.id === target.attributeId);
  return attribute !== undefined && (!attribute.localizable || target.locale !== unscoped);
};

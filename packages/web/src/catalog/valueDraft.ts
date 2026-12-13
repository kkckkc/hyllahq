import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { widgetOf } from '../attributeTypes/registry';

/** What is being edited for an attribute. Text is kept as typed; the server does the validating. */
export type ValueDraft =
  | { kind: 'text'; text: string }
  | { kind: 'boolean'; checked: boolean }
  | { kind: 'measurement'; amount: string; unit: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'price'; rows: { amount: string; currency: string }[] }
  | { kind: 'table'; rows: Record<string, string | boolean>[] }
  /** A plugin's type, which edits the value itself */
  | { kind: 'custom'; value: unknown };

export type ValueChange = { action: 'set'; value: unknown } | { action: 'clear' };

type Cell = { locale: string; channel: string };

/** The locale and channel a value of the attribute is stored under. */
export const valueCell = (attribute: Attribute, locale: string, channel: string): Cell => ({
  locale: attribute.localizable ? locale : unscoped,
  channel: attribute.scopable ? channel : unscoped
});

/** The draft for a stored value, or an empty one when there is none. */
export const draftFromValue = (attribute: Attribute, value: unknown): ValueDraft =>
  widgetOf(attribute.type).draftFrom(value, attribute.config);

/** What to send for a draft: the value to store, or that the value is to be removed. */
export const changeFromDraft = (attribute: Attribute, draft: ValueDraft): ValueChange => {
  const widget = widgetOf(attribute.type);
  return widget.isEmpty(draft)
    ? { action: 'clear' }
    : { action: 'set', value: widget.valueFrom(draft, attribute.config) };
};

export const sameDraft = (a: ValueDraft, b: ValueDraft) => JSON.stringify(a) === JSON.stringify(b);

/** An edit with the cell it belongs to, so it survives a change of locale or channel. */
export type CellEdit = {
  attribute: Attribute;
  locale: string;
  channel: string;
  draft: ValueDraft;
};

export const editKey = (attributeId: string, locale: string, channel: string) =>
  `${attributeId}:${locale}:${channel}`;

/** The initial values to send when creating a record; an emptied draft has nothing to send. */
export const initialValues = (edits: CellEdit[]) =>
  edits.flatMap(({ attribute, locale, channel, draft }) => {
    const change = changeFromDraft(attribute, draft);
    return change.action === 'set'
      ? [{ attribute_id: attribute.id, locale, channel, value: change.value }]
      : [];
  });

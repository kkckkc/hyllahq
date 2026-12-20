import { type ContentScope, sharedScope } from './contentScope';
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

type Cell = ContentScope & { locale: string };

/** The locale and scope a value of the attribute is stored under. */
export const valueCell = (attribute: Attribute, locale: string, scope: ContentScope): Cell => ({
  locale: attribute.localizable ? locale : unscoped,
  ...(attribute.scopable ? { catalog: scope.catalog, channel: scope.channel } : sharedScope)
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

/** An edit with the cell it belongs to, so it survives a change of locale or scope. */
export type CellEdit = Cell & { attribute: Attribute; draft: ValueDraft };

/** Also how the API names a value in the errors of a write. */
export const editKey = (attributeId: string, { locale, catalog, channel }: Cell) =>
  `${attributeId}:${locale}:${catalog}:${channel}`;

/** The initial values to send when creating a record; an emptied draft has nothing to send. */
export const initialValues = (edits: CellEdit[]) =>
  edits.flatMap(({ attribute, locale, catalog, channel, draft }) => {
    const change = changeFromDraft(attribute, draft);
    return change.action === 'set'
      ? [{ attribute_id: attribute.id, locale, catalog, channel, value: change.value }]
      : [];
  });

import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';

/** What is being edited for an attribute. Text is kept as typed; the server does the validating. */
export type ValueDraft =
  | { kind: 'text'; text: string }
  | { kind: 'boolean'; checked: boolean }
  | { kind: 'measurement'; amount: string; unit: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'price'; rows: { amount: string; currency: string }[] }
  | { kind: 'table'; rows: Record<string, string | boolean>[] };

export type ValueChange = { action: 'set'; value: unknown } | { action: 'clear' };

type Cell = { locale: string; channel: string };

/** The locale and channel a value of the attribute is stored under. */
export const valueCell = (attribute: Attribute, locale: string, channel: string): Cell => ({
  locale: attribute.localizable ? locale : unscoped,
  channel: attribute.scopable ? channel : unscoped
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown) => (value === undefined || value === null ? '' : String(value));

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(str) : value === undefined || value === null ? [] : [str(value)];

const tableCell = (value: unknown): string | boolean =>
  typeof value === 'boolean' ? value : str(value);

/** The draft for a stored value, or an empty one when there is none. */
export const draftFromValue = (attribute: Attribute, value: unknown): ValueDraft => {
  switch (attribute.type) {
    case 'boolean':
      return { kind: 'boolean', checked: value === true };
    case 'measurement': {
      const record = isRecord(value) ? value : {};
      return {
        kind: 'measurement',
        amount: str(record['amount']),
        unit: str(record['unit'] ?? attribute.config.default_unit)
      };
    }
    case 'multi_select':
      return { kind: 'list', items: asList(value) };
    case 'entity_reference':
      return { kind: 'list', items: asList(value) };
    case 'price':
      return {
        kind: 'price',
        rows: Array.isArray(value)
          ? value.filter(isRecord).map(row => ({
              amount: str(row['amount']),
              currency: str(row['currency'])
            }))
          : []
      };
    case 'table':
      return {
        kind: 'table',
        rows: Array.isArray(value)
          ? value
              .filter(isRecord)
              .map(row =>
                Object.fromEntries(
                  attribute.config.columns.map(column => [column.code, tableCell(row[column.code])])
                )
              )
          : []
      };
    default:
      return { kind: 'text', text: str(value) };
  }
};

const isEmpty = (draft: ValueDraft): boolean => {
  switch (draft.kind) {
    case 'text':
      return draft.text.trim() === '';
    case 'boolean':
      return false;
    case 'measurement':
      return draft.amount.trim() === '';
    case 'list':
      return draft.items.length === 0;
    case 'price':
    case 'table':
      return draft.rows.length === 0;
  }
};

const numeric = (text: string): unknown => {
  const parsed = Number(text);
  // Anything else goes as typed, so the server explains what is wrong with it
  return text.trim() !== '' && Number.isFinite(parsed) ? parsed : text;
};

const tableCellValue = (kind: string, cell: string | boolean | undefined): unknown => {
  if (kind === 'boolean') return cell === true;
  const text = typeof cell === 'string' ? cell : '';
  if (kind === 'integer') return text.trim() === '' ? undefined : numeric(text);
  return text.trim() === '' ? undefined : text;
};

/** What to send for a draft: the value to store, or that the value is to be removed. */
export const changeFromDraft = (attribute: Attribute, draft: ValueDraft): ValueChange => {
  if (isEmpty(draft)) return { action: 'clear' };
  switch (draft.kind) {
    case 'boolean':
      return { action: 'set', value: draft.checked };
    case 'measurement':
      return {
        action: 'set',
        value: { amount: numeric(draft.amount), unit: draft.unit }
      };
    case 'list':
      return {
        action: 'set',
        value:
          attribute.type === 'entity_reference' && !attribute.config.multiple
            ? draft.items[0]
            : draft.items
      };
    case 'price':
      return { action: 'set', value: draft.rows };
    case 'table': {
      if (attribute.type !== 'table') return { action: 'clear' };
      const { columns } = attribute.config;
      const rows = draft.rows.map(row =>
        Object.fromEntries(
          columns.flatMap(column => {
            const cell = tableCellValue(column.kind, row[column.code]);
            return cell === undefined ? [] : [[column.code, cell]];
          })
        )
      );
      return { action: 'set', value: rows };
    }
    case 'text':
      return {
        action: 'set',
        value: attribute.type === 'number' ? numeric(draft.text) : draft.text
      };
  }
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

import { fromDecimalText } from '../i18n/decimalText';
import type { Draft } from '../attributes/attributeDraft';
import type { ValueDraft } from '../catalog/valueDraft';
import type { GridWidget } from './widget';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const str = (value: unknown) => (value === undefined || value === null ? '' : String(value));

export const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(str) : value === undefined || value === null ? [] : [str(value)];

export const numeric = (text: string): unknown => {
  const parsed = Number(fromDecimalText(text));
  // Anything else goes as typed, so the server explains what is wrong with it
  return text.trim() !== '' && Number.isFinite(parsed) ? parsed : text;
};

export const isEmptyDraft = (draft: ValueDraft): boolean => {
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
    case 'custom':
      return draft.value === undefined || draft.value === null || draft.value === '';
  }
};

/** The draft of the types whose value is typed as one string. */
export const textDrafts = {
  draftFrom: (value: unknown): ValueDraft => ({ kind: 'text', text: str(value) }),
  valueFrom: (draft: ValueDraft): unknown => (draft.kind === 'text' ? draft.text : undefined),
  isEmpty: isEmptyDraft
};

/** The grid editing of the types whose value is typed as one string. */
export const textGrid: GridWidget = {
  textOf: str,
  draftOf: text => ({ kind: 'text', text })
};

export const severityOf = (draft: Draft) =>
  draft.severity === 'warning' ? { severity: 'warning' } : {};

export const uniqueOf = (draft: Draft) => (draft.unique ? { unique: true } : {});

export const noSettings = {
  fromConfig: (): Partial<Draft> => ({}),
  toConfig: (): Record<string, unknown> => ({})
};

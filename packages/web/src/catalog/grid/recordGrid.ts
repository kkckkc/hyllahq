import type { ContentScope } from '../contentScope';
import { t } from '../../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { BULK_MAX_RECORDS, type BulkChange } from '@hyllahq/api-types/recordsContract';
import { widgetOf } from '../../attributeTypes/registry';
import { changeFromDraft, editKey, valueCell, type ValueDraft } from '../valueDraft';

/** Whether the grid edits the type as text; the rest are edited on the record's own page. */
export const isGridEditable = (attribute: Attribute) => widgetOf(attribute.type).grid !== undefined;

/** One pending edit: the text typed for an attribute at a locale and scope. */
export type StagedCell = ContentScope & { attributeId: string; locale: string; text: string };

/** Pending edits by record id, then by cell key (see `editKey`). */
export type Staged = Record<string, Record<string, StagedCell>>;

export const stageCell = (
  staged: Staged,
  rowId: string,
  attribute: Attribute,
  locale: string,
  scope: ContentScope,
  text: string,
  saved: string
): Staged => {
  const cell = valueCell(attribute, locale, scope);
  const key = editKey(attribute.id, cell);
  const row = { ...staged[rowId] };
  // Editing back to what is saved drops the change
  if (text === saved) delete row[key];
  else row[key] = { attributeId: attribute.id, ...cell, text };
  const next = { ...staged };
  if (Object.keys(row).length === 0) delete next[rowId];
  else next[rowId] = row;
  return next;
};

export const countStaged = (staged: Staged) =>
  Object.values(staged).reduce((sum, row) => sum + Object.keys(row).length, 0);

const draftOf = (attribute: Attribute, text: string): ValueDraft =>
  widgetOf(attribute.type).grid?.draftOf(text, attribute.config) ?? { kind: 'text', text };

/** The bulk write records for the pending edits, one per edited record. */
export const bulkRecords = (staged: Staged, attributes: ReadonlyMap<string, Attribute>) =>
  Object.entries(staged).map(([id, cells]) => ({
    ref: id,
    match: { id },
    values: Object.values(cells).flatMap(cell => {
      const attribute = attributes.get(cell.attributeId);
      if (!attribute) return [];
      const change = changeFromDraft(attribute, draftOf(attribute, cell.text));
      return [
        {
          attribute_id: cell.attributeId,
          locale: cell.locale,
          catalog: cell.catalog,
          channel: cell.channel,
          value: change.action === 'set' ? change.value : null
        }
      ];
    })
  }));

export type BulkRecordInput = ReturnType<typeof bulkRecords>[number];

/** Splits the records into calls the API accepts. */
export const chunkRecords = <T>(records: readonly T[], size = BULK_MAX_RECORDS): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < records.length; i += size) chunks.push(records.slice(i, i + size));
  return chunks;
};

export type RowResult = {
  ref?: string;
  status: 'created' | 'updated' | 'unchanged' | 'error';
  error?: { message: string; field_errors?: Record<string, string> };
  changes?: BulkChange[];
};

/** Rows that were saved, or had nothing to change, leave the pending edits; failed ones stay. */
export const settle = (staged: Staged, results: readonly RowResult[]): Staged => {
  const next = { ...staged };
  for (const result of results) {
    if (result.ref !== undefined && result.status !== 'error') delete next[result.ref];
  }
  return next;
};

/** The message for each pending cell the server rejected, keyed by record id and cell key. */
export const cellErrors = (
  results: readonly RowResult[]
): Record<string, Record<string, string>> => {
  const errors: Record<string, Record<string, string>> = {};
  for (const result of results) {
    if (result.status !== 'error' || result.ref === undefined) continue;
    const fields = result.error?.field_errors;
    errors[result.ref] = fields ?? { '': result.error?.message ?? t('catalog.notSaved') };
  }
  return errors;
};

/** Cells of pasted spreadsheet text, as rows of text. */
export const parseTsv = (text: string): string[][] => {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  return lines.map(line => line.split('\t'));
};

/** Where pasted cells land: from the selected cell down and to the right, within the grid. */
export const pasteTargets = (
  start: { row: number; col: number },
  cells: string[][],
  rows: number,
  cols: number
) =>
  cells.flatMap((line, r) =>
    line.flatMap((text, c) =>
      start.row + r < rows && start.col + c < cols
        ? [{ row: start.row + r, col: start.col + c, text }]
        : []
    )
  );

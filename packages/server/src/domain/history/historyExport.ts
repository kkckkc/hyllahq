import type { AuditExportFormat } from '@hyllahq/api-types/auditContract';
import { cell, exportHeaderOf } from '../audit/auditExport';
import { formatCsvRecord } from '../transfers/csv';
import type { LoggedChangeDb } from './db/historyDatabase';
import { parseValueTargetKey } from './historyService';

const COLUMNS = [
  'created_at',
  'version',
  'record_id',
  'actor',
  'actor_name',
  'token',
  'job',
  'source',
  'message',
  'kind',
  'target_key',
  'field',
  'action',
  'old_value',
  'new_value'
] as const;

type Names = {
  attribute: (id: string) => string | undefined;
  actor: (id: string) => string | undefined;
};

const toRow = (change: LoggedChangeDb, names: Names): Record<(typeof COLUMNS)[number], unknown> => {
  const isValue = change.kind === 'value' || change.kind === 'conflict';
  const { attributeId } = parseValueTargetKey(change.target_key);
  return {
    created_at: change.created_at.toISOString(),
    version: change.sequence,
    record_id: change.entity_id,
    actor: change.actor,
    actor_name: change.actor === null ? null : (names.actor(change.actor) ?? null),
    token: change.token,
    job: change.job,
    source: change.source,
    message: change.message,
    kind: change.kind,
    target_key: change.target_key,
    field: isValue ? (names.attribute(attributeId) ?? attributeId) : change.target_key,
    action: change.old_value === null ? 'added' : change.new_value === null ? 'removed' : 'changed',
    old_value: change.old_value,
    new_value: change.new_value
  };
};

/** The changes as the text of a file, one per line. */
export const historyFile = (
  format: AuditExportFormat,
  changes: readonly LoggedChangeDb[],
  names: Names
) => {
  const rows = changes.map(change => toRow(change, names));
  return format === 'jsonl'
    ? rows.map(row => `${JSON.stringify(row)}\n`).join('')
    : exportHeaderOf(COLUMNS) +
        rows.map(row => formatCsvRecord(COLUMNS.map(column => cell(row[column])))).join('');
};

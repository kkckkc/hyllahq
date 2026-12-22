import type {
  AuditEntry,
  AuditExportFormat,
  AuditFilterInput
} from '@hyllahq/api-types/auditContract';
import type { DatabaseAdapter } from '../../db/database';
import { formatCsvRecord, UTF8_BOM } from '../transfers/csv';
import type { AuditCursor, AuditEntryDb, AuditFilter } from './db/auditDatabase';

export const toEntry = (entry: AuditEntryDb): AuditEntry => ({
  id: entry.id,
  sequence: entry.sequence,
  ordinal: entry.ordinal,
  created_at: entry.created_at.toISOString(),
  actor: entry.actor,
  token: entry.token,
  job: entry.job,
  source: entry.source,
  message: entry.message,
  target_kind: entry.target_kind,
  target_id: entry.target_id,
  target_label: entry.target_label,
  action: entry.action,
  security_type: entry.security_type,
  client_ip: entry.client_ip,
  schema_version: entry.schema_version,
  entity_id: entry.entity_id,
  old_value: entry.old_value,
  new_value: entry.new_value
});

/** An unparseable date is ignored rather than failing the whole search. */
const toDate = (iso: string | undefined) => {
  const date = iso === undefined ? undefined : new Date(iso);
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

export const toFilter = (
  workspaceId: string,
  input: AuditFilterInput,
  page: { limit: number; offset?: number; after?: AuditCursor | undefined }
): AuditFilter => ({
  workspaceId,
  q: input.q?.trim() || undefined,
  kind: input.kind,
  action: input.action,
  actor: input.actor,
  targetId: input.target_id,
  entityId: input.entity_id,
  from: toDate(input.from),
  to: toDate(input.to),
  after: page.after,
  limit: page.limit,
  offset: page.offset ?? 0
});

export const EXPORT_CONTENT_TYPES: Record<AuditExportFormat, string> = {
  csv: 'text/csv',
  jsonl: 'application/x-ndjson'
};

export const exportFileName = (format: AuditExportFormat, at = new Date()) =>
  `audit-log-${at.toISOString().slice(0, 10)}.${format}`;

const CSV_COLUMNS = [
  'created_at',
  'id',
  'actor',
  'actor_name',
  'token',
  'job',
  'source',
  'message',
  'target_kind',
  'target_id',
  'target_label',
  'action',
  'security_type',
  'client_ip',
  'schema_version',
  'entity_id',
  'old_value',
  'new_value'
] as const;

/** The first line of a CSV file with these columns. */
export const exportHeaderOf = (columns: readonly string[]) => UTF8_BOM + formatCsvRecord(columns);

/** What a file starts with, before its entries. */
export const exportHeader = (format: AuditExportFormat) =>
  format === 'csv' ? exportHeaderOf(CSV_COLUMNS) : '';

export const cell = (value: unknown) =>
  value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** The lines of a page of entries. Names are looked up once each, for the CSV file. */
export const createExportWriter = (format: AuditExportFormat) => {
  const names = new Map<string, string>();
  const nameOf = async (db: DatabaseAdapter, id: string | null) => {
    if (id === null) return '';
    let name = names.get(id);
    if (name === undefined) {
      name = (await db.auth.getUser(id))?.display_name ?? '';
      names.set(id, name);
    }
    return name;
  };

  return async (db: DatabaseAdapter, entries: AuditEntryDb[]) => {
    let text = '';
    for (const entry of entries.map(toEntry)) {
      if (format === 'jsonl') {
        text += `${JSON.stringify(entry)}\n`;
        continue;
      }
      const row = { ...entry, actor_name: await nameOf(db, entry.actor) };
      text += formatCsvRecord(CSV_COLUMNS.map(column => cell(row[column])));
    }
    return text;
  };
};

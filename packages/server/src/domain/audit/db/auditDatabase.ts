export type AuditAction = 'create' | 'update' | 'delete' | 'move' | 'migrate' | 'merge';

/** What an event describes. Schema kinds carry a schema version. */
export const AUDIT_KINDS = [
  'attribute',
  'attribute_group',
  'entity_type',
  'family',
  'variant_definition',
  'entity',
  'value',
  'member',
  'role',
  'import_source',
  'channel',
  'locale',
  'catalog',
  'category_tree',
  'category'
] as const;

export type AuditKind = (typeof AUDIT_KINDS)[number];

export type AuditEventDb = {
  change_set_id: string;
  ordinal: number;
  workspace_id: string;
  target_kind: AuditKind;
  target_id: string;
  /** What the target was called when the event happened, so the log reads after a delete. */
  target_label: string | null;
  action: AuditAction;
  /** Counts the events of one schema target; null for records and values. */
  schema_version: number | null;
  /** The record the event concerns, if any, so that the history of one record can be listed. */
  entity_id: string | null;
  old_value: unknown;
  new_value: unknown;
};

/** An event with what its change set says about who, when and in which order. */
export type AuditEntryDb = AuditEventDb & {
  sequence: number;
  actor: string | null;
  token: string | null;
  job: string | null;
  source: string;
  message: string | null;
  created_at: Date;
};

export type AuditFilter = {
  workspaceId: string;
  /** Matches the label and id of the target. */
  q?: string | undefined;
  kind?: AuditKind | undefined;
  action?: AuditAction | undefined;
  actor?: string | undefined;
  targetId?: string | undefined;
  entityId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  limit: number;
  offset: number;
};

export type AuditDatabase = {
  /** Appends events to an existing change set. */
  insertEvents(events: AuditEventDb[]): Promise<void>;
  /** The schema version the next event of the target gets: one more than the latest, from 1. */
  nextSchemaVersion(workspaceId: string, kind: AuditKind, targetId: string): Promise<number>;
  /** Newest first. */
  listEntries(filter: AuditFilter): Promise<{ items: AuditEntryDb[]; total: number }>;
  /** Deletes the events, and then the change sets left empty, from before the date. */
  deleteBefore(before: Date): Promise<number>;
};

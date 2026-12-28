import type { SecurityEventType } from '../../auth/db/authDatabase';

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
  'category_mapping',
  'category',
  'rule',
  'glossary_term',
  'workspace_publication',
  'recurring_definition',
  'delivery_target',
  'live_delivery',
  'change_policy'
] as const;

export type AuditKind = (typeof AUDIT_KINDS)[number];

/** What an entry of the log is about: a change, or a security event. */
export type AuditLogKind = AuditKind | 'security';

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

/**
 * An entry of the log: a change event with what its change set says about who, when and in which
 * order, or a security event, which has no change set.
 */
export type AuditEntryDb = {
  id: string;
  /** Null for security events, as are the ordinal and the action. */
  sequence: number | null;
  ordinal: number | null;
  target_kind: AuditLogKind;
  target_id: string;
  target_label: string | null;
  action: AuditAction | null;
  security_type: SecurityEventType | null;
  client_ip: string | null;
  schema_version: number | null;
  entity_id: string | null;
  old_value: unknown;
  new_value: unknown;
  actor: string | null;
  token: string | null;
  job: string | null;
  source: string;
  message: string | null;
  created_at: Date;
};

/** The place of an entry, to continue a listing after it. */
export type AuditCursor = Pick<AuditEntryDb, 'created_at' | 'sequence' | 'ordinal' | 'id'>;

export type AuditFilter = {
  workspaceId: string;
  /** Matches the label and id of the target; the username and address of a security event. */
  q?: string | undefined;
  kind?: AuditLogKind | undefined;
  action?: AuditAction | undefined;
  actor?: string | undefined;
  targetId?: string | undefined;
  entityId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  /** Only entries that come after this one. */
  after?: AuditCursor | undefined;
  limit: number;
  offset: number;
};

export type AuditDatabase = {
  /** Appends events to an existing change set. */
  insertEvents(events: AuditEventDb[]): Promise<void>;
  /** The schema version the next event of the target gets: one more than the latest, from 1. */
  nextSchemaVersion(workspaceId: string, kind: AuditKind, targetId: string): Promise<number>;
  /** Changes and security events, newest first. */
  listEntries(filter: AuditFilter): Promise<{ items: AuditEntryDb[]; total: number }>;
  /**
   * Deletes the change events from before the date, except the latest version of each schema
   * target, which the next version is numbered after.
   */
  deleteBefore(before: Date): Promise<number>;
};

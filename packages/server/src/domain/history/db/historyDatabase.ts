export const HISTORY_KINDS = [
  'field',
  'value',
  'catalog',
  'relation',
  'category',
  'identifier',
  'asset',
  'asset_hidden',
  'asset_alt',
  'conflict'
] as const;

export type HistoryKind = (typeof HISTORY_KINDS)[number];

export type EntityChangeDb = {
  change_set_id: string;
  ordinal: number;
  workspace_id: string;
  entity_id: string;
  kind: HistoryKind;
  target_key: string;
  /** Null when the target did not exist before */
  old_value: unknown;
  /** Null when the target does not exist any more */
  new_value: unknown;
};

export type HistoryVersionDb = {
  sequence: number;
  actor: string | null;
  token: string | null;
  job: string | null;
  source: string;
  message: string | null;
  created_at: Date;
  change_count: number;
};

/** A place in the changes of a run, in the order they were made. */
export type ChangeCursor = { sequence: number; ordinal: number };

export type HistoryDatabase = {
  /** Appends changes to an existing change set. */
  insertChanges(changes: EntityChangeDb[]): Promise<void>;
  /** The versions of one record, newest first, after applying any alt-text locale limit. */
  listVersions(
    workspaceId: string,
    entityId: string,
    limit: number,
    offset: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<{ items: HistoryVersionDb[]; total: number }>;
  /** The changes a record had at `sequence`, in order; empty when it had none then. */
  listChangesAt(
    workspaceId: string,
    entityId: string,
    sequence: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<{ version: HistoryVersionDb; changes: EntityChangeDb[] } | null>;
  /** The value changes a job run made, in the order it made them, after the cursor. */
  listValueChangesByJob(
    workspaceId: string,
    job: string,
    after: ChangeCursor | null,
    limit: number
  ): Promise<(EntityChangeDb & { sequence: number })[]>;
  /** All changes a job made to one value, in the order it made them. */
  listValueChangesByJobAtTarget(
    workspaceId: string,
    job: string,
    entityId: string,
    targetKey: string
  ): Promise<(EntityChangeDb & { sequence: number })[]>;
  /** Changes to the record with `after < sequence <= upTo`, in sequence order. */
  listChangesBetween(
    workspaceId: string,
    entityId: string,
    after: number,
    upTo: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<(EntityChangeDb & { sequence: number })[]>;
};

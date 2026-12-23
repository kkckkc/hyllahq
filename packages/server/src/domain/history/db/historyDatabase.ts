export const HISTORY_KINDS = [
  'field',
  'value',
  'catalog',
  'relation',
  'category',
  'category_override',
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
  /** The id of the other record the version is from; null when it changed the record itself. */
  merged_record: string | null;
};

/** What a change is about, without the values. */
export type ChangeTargetDb = Pick<EntityChangeDb, 'entity_id' | 'kind' | 'target_key'> & {
  sequence: number;
  /** Whether the target existed before, and whether it did after */
  had_old: boolean;
  has_new: boolean;
};

/** A change with the version it is part of. */
export type LoggedChangeDb = EntityChangeDb &
  Omit<HistoryVersionDb, 'change_count' | 'merged_record'>;

/** A place in the changes of a run, in the order they were made. */
export type ChangeCursor = { sequence: number; ordinal: number };

export type HistoryDatabase = {
  /** Appends changes to an existing change set. */
  listChangeSet(workspaceId: string, id: string): Promise<EntityChangeDb[]>;
  insertChanges(changes: EntityChangeDb[]): Promise<void>;
  /**
   * The versions of one record, newest first, after applying any alt-text locale limit. The first
   * id is the record; the others are records merged into it, whose versions are listed with it. A
   * version that changed the record counts only those changes.
   */
  listVersions(
    workspaceId: string,
    entityIds: readonly string[],
    limit: number,
    offset: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<{ items: HistoryVersionDb[]; total: number }>;
  /**
   * The changes a record had at `sequence`, in order; empty when it had none then. Ids as for
   * `listVersions`: changes of merged records are returned when the record itself has none.
   */
  listChangesAt(
    workspaceId: string,
    entityIds: readonly string[],
    sequence: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<{ version: HistoryVersionDb; changes: EntityChangeDb[] } | null>;
  /** The sequence of the last version of the record itself at or before `sequence`. */
  latestVersionAt(
    workspaceId: string,
    entityId: string,
    sequence: number,
    altLocales?: 'all' | readonly string[]
  ): Promise<number | null>;
  /** What the versions at `sequences` changed on the records, in order, without the values. */
  listChangeTargets(
    workspaceId: string,
    entityIds: readonly string[],
    sequences: readonly number[],
    altLocales?: 'all' | readonly string[]
  ): Promise<ChangeTargetDb[]>;
  /** All changes to the records, newest version first and in order within one. */
  listChangeLog(
    workspaceId: string,
    entityIds: readonly string[],
    altLocales?: 'all' | readonly string[]
  ): Promise<LoggedChangeDb[]>;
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

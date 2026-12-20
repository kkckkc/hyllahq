import type { ConflictStatus } from '@hyllahq/api-types/conflictsContract';

export type ConflictDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  /** `''` when not localised */
  locale: string;
  /** `''` when not catalog specific */
  catalog: string;
  /** `''` when not channel specific */
  channel: string;
  /** The upstream source, such as `import:erp` */
  source: string;
  manual_value: unknown;
  upstream_value: unknown;
  job: string | null;
  status: ConflictStatus;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

/** A value address without its source: where a hand edit and upstream values meet. */
export type ConflictAddress = {
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
};

export type ConflictFilter = {
  status: ConflictStatus;
  entity_id?: string;
  attribute_id?: string;
  source?: string;
  job?: string;
};

/** Conflicts between upstream values and values set by hand. No method opens a transaction. */
export type ConflictsDatabase = {
  /**
   * Opens a conflict, or updates the values and job of the one open for the same address and
   * source, keeping its id and creation time. Returns the open conflict.
   */
  upsertOpen(conflict: ConflictDb): Promise<ConflictDb>;
  /** The open conflicts at an address, of every upstream source. */
  listOpenAt(address: ConflictAddress): Promise<ConflictDb[]>;
  /** The open conflicts on the entities, for reading their values. */
  listOpenForEntities(workspaceId: string, entityIds: string[]): Promise<ConflictDb[]>;
  getConflict(workspaceId: string, id: string): Promise<ConflictDb | null>;
  /** Most recently changed first. */
  listConflicts(workspaceId: string, filter: ConflictFilter): Promise<ConflictDb[]>;
  /**
   * Closes an open conflict. False when it is not open, or was updated since `expectedUpdatedAt`.
   */
  closeConflict(
    workspaceId: string,
    id: string,
    status: Exclude<ConflictStatus, 'open'>,
    resolvedBy: string | null,
    at: Date,
    expectedUpdatedAt?: Date
  ): Promise<boolean>;
};

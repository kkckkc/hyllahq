import type { ColumnMapping, CreateRecords } from '@hyllahq/api-types/transfersContract';

export type ImportSourceDb = {
  id: string;
  workspace_id: string;
  /** Values are written as source `import:<code>`. */
  code: string;
  name: string;
  match_column: string;
  match_system: string;
  columns: ColumnMapping[];
  create_spec: CreateRecords | null;
  created_at: Date;
  updated_at: Date;
};

/** What a source last applied to the record a row names. */
export type ImportFingerprintDb = {
  workspace_id: string;
  /** The value source, e.g. `import:erp`; one-off imports have theirs too. */
  source: string;
  /** The identifier of the record in the input. */
  record_key: string;
  entity_id: string;
  hash: string;
  run_id: string | null;
  updated_at: Date;
};

/** Saved import sources and the fingerprints of the rows they applied. No method opens a transaction. */
export type ImportSourcesDatabase = {
  listSources(workspaceId: string): Promise<ImportSourceDb[]>;
  getSource(workspaceId: string, id: string): Promise<ImportSourceDb | null>;
  /** Throws a `unique` DatabaseError when the code is taken. */
  createSource(source: ImportSourceDb): Promise<void>;
  /** Replaces all but the code and creation time. False if it is gone. */
  updateSource(source: ImportSourceDb): Promise<boolean>;
  deleteSource(workspaceId: string, id: string): Promise<boolean>;

  getFingerprint(
    workspaceId: string,
    source: string,
    recordKey: string
  ): Promise<ImportFingerprintDb | null>;
  putFingerprint(fingerprint: ImportFingerprintDb): Promise<void>;
  /** Makes what was applied to a record count for another, for when the two are merged. */
  moveFingerprints(workspaceId: string, from: string, to: string): Promise<void>;
  /** Forgets what a source applied, so its next import applies every row. */
  deleteFingerprints(workspaceId: string, source: string): Promise<number>;
};

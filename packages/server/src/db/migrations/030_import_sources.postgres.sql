-- Records a run skipped because nothing changed since they were last applied
ALTER TABLE job_run ADD COLUMN progress_unchanged INTEGER NOT NULL DEFAULT 0;

-- An upstream system whose files are imported with a saved mapping, written as source import:<code>
CREATE TABLE import_source (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  code         TEXT NOT NULL,
  name         TEXT NOT NULL,
  match_column TEXT NOT NULL,
  match_system TEXT NOT NULL,
  columns      JSONB NOT NULL,
  create_spec  JSONB,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, code)
);

-- What a source last applied to a record, so an unchanged row is skipped on the next import
CREATE TABLE import_fingerprint (
  workspace_id TEXT NOT NULL,
  source       TEXT NOT NULL,
  record_key   TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  hash         TEXT NOT NULL,
  run_id       TEXT,
  updated_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, source, record_key),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX import_fingerprint_entity ON import_fingerprint (workspace_id, entity_id);

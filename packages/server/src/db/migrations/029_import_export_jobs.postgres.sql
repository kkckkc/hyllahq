-- Runs started in a workspace, by a user, report progress and can be resumed from a checkpoint
ALTER TABLE job_run ADD COLUMN workspace_id TEXT;
ALTER TABLE job_run ADD COLUMN created_by TEXT;
ALTER TABLE job_run ADD COLUMN progress_total INTEGER;
ALTER TABLE job_run ADD COLUMN progress_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_run ADD COLUMN progress_changed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_run ADD COLUMN progress_failed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_run ADD COLUMN checkpoint JSONB;
ALTER TABLE job_run ADD COLUMN cancel_requested_at TIMESTAMPTZ;

CREATE INDEX job_run_workspace ON job_run (workspace_id, created_at);

-- What went wrong with one record (a row of a file, an entity) while the rest went on
CREATE TABLE job_record_error (
  run_id     TEXT NOT NULL REFERENCES job_run (id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  record_ref TEXT NOT NULL,
  record_key TEXT,
  entity_id  TEXT,
  field      TEXT,
  code       TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (run_id, seq)
);

-- Files uploaded for, or written by, a run; stored in parts so they are written incrementally
CREATE TABLE job_file (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id       TEXT REFERENCES job_run (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('import', 'export')),
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX job_file_workspace ON job_file (workspace_id, created_at);
CREATE INDEX job_file_run ON job_file (run_id);

CREATE TABLE job_file_part (
  file_id TEXT NOT NULL REFERENCES job_file (id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  data    BYTEA NOT NULL,
  PRIMARY KEY (file_id, seq)
);

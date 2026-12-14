-- Where a channel is delivered, and when: a file kept for download, an HTTP push, an upload to S3
-- or to an SFTP server, on demand or on a schedule (#43). A run holds the records the owner, who
-- saved the target last, can see within reach, the grants stored with the target.
CREATE TABLE delivery_target (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  method           TEXT NOT NULL CHECK (method IN ('file', 'http', 's3', 'sftp')),
  format           TEXT NOT NULL CHECK (format IN ('json', 'csv')),
  locale           TEXT NOT NULL,
  config           JSONB NOT NULL,
  -- Encrypted with the installation's key; never returned
  secret_encrypted TEXT,
  enabled          BOOLEAN NOT NULL,
  recurrence       JSONB,
  owner_user_id    TEXT NOT NULL REFERENCES app_user (id),
  reach            JSONB,
  schedule_id      TEXT,
  created_at       TIMESTAMPTZ NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX delivery_target_name ON delivery_target (workspace_id, channel_code, name);

-- One row per delivery, kept as long as the job runs are
CREATE TABLE delivery_run (
  id           TEXT PRIMARY KEY,
  target_id    TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  job_run_id   TEXT REFERENCES job_run (id) ON DELETE SET NULL,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('manual', 'schedule')),
  status       TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  records      INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0,
  file_id      TEXT,
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  started_at   TIMESTAMPTZ,
  finished_at  TIMESTAMPTZ
);

CREATE INDEX delivery_run_target ON delivery_run (target_id, created_at);
CREATE INDEX delivery_run_created ON delivery_run (created_at);
CREATE UNIQUE INDEX delivery_run_job ON delivery_run (job_run_id) WHERE job_run_id IS NOT NULL;

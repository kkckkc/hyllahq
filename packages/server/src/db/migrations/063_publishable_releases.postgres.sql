CREATE TABLE channel_release (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  channel_code      TEXT NOT NULL,
  locale            TEXT NOT NULL,
  name              TEXT NOT NULL,
  created_by        TEXT NOT NULL,
  token_id          TEXT,
  created_at        TIMESTAMPTZ NOT NULL,
  job_run_id        TEXT REFERENCES job_run (id) ON DELETE SET NULL,
  selection         TEXT NOT NULL,
  captured_at       TIMESTAMPTZ,
  selected_products INTEGER,
  excluded_products INTEGER,
  records           INTEGER,
  snapshot          TEXT,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX channel_release_channel ON channel_release (workspace_id, channel_code, created_at, id);
CREATE INDEX channel_release_job ON channel_release (job_run_id);

ALTER TABLE delivery_run ADD COLUMN release_id TEXT REFERENCES channel_release (id);
CREATE INDEX delivery_run_release ON delivery_run (release_id);

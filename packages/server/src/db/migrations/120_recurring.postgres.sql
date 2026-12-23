-- Releases and workspace publications that are made on a schedule (#539). When they run is kept by
-- the job schedule named after the definition. JSON is kept as text.
CREATE TABLE recurring_definition (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  -- A release has a channel and what is released of it; a publication selects its own records
  channel_code   TEXT,
  name           TEXT,
  locale         TEXT,
  selection      TEXT,
  targets        TEXT,
  publication_id TEXT UNIQUE REFERENCES workspace_publication (id) ON DELETE CASCADE,
  run_unchanged  BOOLEAN NOT NULL,
  -- Whom runs act as
  owner_id       TEXT NOT NULL,
  pause_reason   TEXT,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  CHECK ((channel_code IS NULL) <> (publication_id IS NULL)),
  CHECK (channel_code IS NULL OR (name IS NOT NULL AND locale IS NOT NULL
    AND selection IS NOT NULL AND targets IS NOT NULL))
);
CREATE INDEX recurring_definition_channel ON recurring_definition (workspace_id, channel_code);

-- What came of each run. How a release goes on after that is read from the release.
CREATE TABLE recurring_run (
  id             TEXT PRIMARY KEY,
  definition_id  TEXT NOT NULL REFERENCES recurring_definition (id) ON DELETE CASCADE,
  -- Not a key, as finished job runs are deleted sooner
  job_run_id     TEXT NOT NULL UNIQUE,
  outcome        TEXT NOT NULL CHECK (outcome IN ('released', 'published', 'skipped', 'failed')),
  reason         TEXT,
  release_id     TEXT UNIQUE REFERENCES channel_release (id) ON DELETE CASCADE,
  version_number INTEGER,
  matched        INTEGER,
  sent           INTEGER,
  held_back      INTEGER,
  -- Of what was sent, to tell whether anything changed since
  content_hash   TEXT,
  created_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX recurring_run_definition ON recurring_run (definition_id, created_at);

ALTER TABLE workspace_publication_version ADD COLUMN content_hash TEXT;

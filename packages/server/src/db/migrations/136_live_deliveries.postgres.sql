-- Live deliveries (#695): which products are kept up to date, on which targets of any channel, and how
-- often. They replace the schedule of each target and recurring releases. When they run is kept by the
-- job schedule named after the live delivery. Schedules from before are not carried over.
CREATE TABLE live_delivery (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (length(name) > 0),
  -- The criteria, as JSON text; null sends everything the channels publish
  selection      TEXT,
  when_unmatched TEXT NOT NULL CHECK (when_unmatched IN ('remove', 'keep')),
  run_unchanged  BOOLEAN NOT NULL,
  -- Whom the criteria are searched as
  owner_id       TEXT NOT NULL,
  pause_reason   TEXT,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX live_delivery_workspace ON live_delivery (workspace_id);

-- A target belongs to at most one
CREATE TABLE live_delivery_target (
  target_id        TEXT PRIMARY KEY REFERENCES delivery_target (id) ON DELETE CASCADE,
  live_delivery_id TEXT NOT NULL REFERENCES live_delivery (id) ON DELETE CASCADE
);
CREATE INDEX live_delivery_target_delivery ON live_delivery_target (live_delivery_id);

-- One start of a live delivery. How it went for each target is in the delivery runs
CREATE TABLE live_delivery_run (
  id               TEXT PRIMARY KEY,
  live_delivery_id TEXT NOT NULL REFERENCES live_delivery (id) ON DELETE CASCADE,
  -- Not a key, as finished job runs are deleted sooner
  job_run_id       TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL CHECK (status IN ('running', 'sent', 'partial', 'skipped', 'failed')),
  reason           TEXT,
  -- What the outcome is compared by, to tell only when it changes
  outcome          TEXT,
  created_at       TIMESTAMPTZ NOT NULL,
  finished_at      TIMESTAMPTZ
);
CREATE INDEX live_delivery_run_delivery ON live_delivery_run (live_delivery_id, created_at);

ALTER TABLE delivery_run ADD COLUMN live_run_id TEXT REFERENCES live_delivery_run (id) ON DELETE SET NULL;
CREATE INDEX delivery_run_live ON delivery_run (live_run_id);
-- Why it was skipped, which is a status of succeeded, or why the criteria could not be used
ALTER TABLE delivery_run ADD COLUMN reason TEXT;
-- Of what the target was sent, to tell whether anything changed since
ALTER TABLE delivery_run ADD COLUMN content_hash TEXT;

-- No longer matches the criteria of the live delivery, so it is to be taken off the target
ALTER TABLE channel_listing ADD COLUMN unmatched BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE delivery_target DROP COLUMN recurrence;
ALTER TABLE delivery_target DROP COLUMN schedule_id;
DELETE FROM job_schedule WHERE name LIKE 'delivery:%' OR name LIKE 'recurring:%';

-- Only workspace publications are repeated now
DROP TABLE recurring_run;
DROP TABLE recurring_definition;
CREATE TABLE recurring_definition (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  publication_id TEXT NOT NULL UNIQUE REFERENCES workspace_publication (id) ON DELETE CASCADE,
  run_unchanged  BOOLEAN NOT NULL,
  -- Whom runs act as
  owner_id       TEXT NOT NULL,
  pause_reason   TEXT,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX recurring_definition_workspace ON recurring_definition (workspace_id);

CREATE TABLE recurring_run (
  id             TEXT PRIMARY KEY,
  definition_id  TEXT NOT NULL REFERENCES recurring_definition (id) ON DELETE CASCADE,
  -- Not a key, as finished job runs are deleted sooner
  job_run_id     TEXT NOT NULL UNIQUE,
  outcome        TEXT NOT NULL CHECK (outcome IN ('published', 'skipped', 'failed')),
  reason         TEXT,
  version_number INTEGER,
  matched        INTEGER,
  sent           INTEGER,
  created_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX recurring_run_definition ON recurring_run (definition_id, created_at);

CREATE TABLE job_schedule (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL UNIQUE,
  job_type           TEXT NOT NULL,
  payload            JSONB NOT NULL,
  priority           INTEGER NOT NULL,
  max_attempts       INTEGER NOT NULL CHECK (max_attempts > 0),
  recurrence         JSONB NOT NULL,
  enabled            BOOLEAN NOT NULL,
  next_occurrence_at TIMESTAMPTZ NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL
);

CREATE TABLE job_run (
  id               TEXT PRIMARY KEY,
  schedule_id      TEXT REFERENCES job_schedule (id) ON DELETE SET NULL,
  job_type         TEXT NOT NULL,
  payload          JSONB NOT NULL,
  priority         INTEGER NOT NULL,
  status           TEXT NOT NULL
                   CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  planned_at       TIMESTAMPTZ NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  attempt_count    INTEGER NOT NULL,
  max_attempts     INTEGER NOT NULL CHECK (max_attempts > 0),
  worker_id        TEXT,
  lease_token      TEXT,
  lease_expires_at TIMESTAMPTZ,
  result           JSONB,
  error            TEXT,
  dedupe_key       TEXT
);

CREATE INDEX job_run_queue ON job_run (status, priority, planned_at, created_at);
CREATE INDEX job_run_created_at ON job_run (created_at);
-- A schedule never overlaps itself
CREATE UNIQUE INDEX job_run_active_schedule ON job_run (schedule_id)
  WHERE status IN ('queued', 'running');
CREATE UNIQUE INDEX job_run_dedupe ON job_run (job_type, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE job_server (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  instance_id  TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('available', 'unavailable')),
  last_seen_at TIMESTAMPTZ NOT NULL
);

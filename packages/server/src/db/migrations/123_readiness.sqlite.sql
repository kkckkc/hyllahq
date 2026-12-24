-- Derived by the job server (#572): whether a root record, with the variants a channel is sent of it,
-- is ready for the channel and locale. A record outside the channel's catalog has no row.
CREATE TABLE readiness_status (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  channel      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  status       TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, channel, locale),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX readiness_status_channel_idx
  ON readiness_status (workspace_id, channel, locale, status, entity_id);

-- Root records waiting to be evaluated, as in quality_stale. `priority` is 0 for a change of the
-- record itself and 1 for one that concerns the whole workspace, which waits for the others.
CREATE TABLE readiness_stale (
  workspace_id    TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  token           TEXT NOT NULL,
  claim           TEXT,
  attempts        INTEGER NOT NULL,
  priority        INTEGER NOT NULL,
  next_attempt_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX readiness_stale_due_idx ON readiness_stale (priority, next_attempt_at);

INSERT INTO readiness_stale (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
SELECT workspace_id, id, 'migration', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM entity WHERE parent_id IS NULL;

-- Suspicious values found by a scan (#57). Derived data: a scan replaces the rows of a workspace.
-- `locale`, `channel` and `currency` are '' when they do not apply; `value` and `detail` are JSON.
CREATE TABLE anomaly (
  id           TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_id    TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  currency     TEXT NOT NULL,
  value        TEXT NOT NULL,
  value_hash   TEXT NOT NULL,
  detail       TEXT NOT NULL,
  detected_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, attribute_id)
    REFERENCES attribute (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX anomaly_entity_idx ON anomaly (workspace_id, entity_id, attribute_id);

-- A finding someone has dismissed. It holds only while the value has the same hash, and is kept
-- apart from the findings so that it survives scans.
CREATE TABLE anomaly_dismissal (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  anomaly_id   TEXT NOT NULL,
  value_hash   TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  dismissed_by TEXT,
  dismissed_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, anomaly_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, attribute_id)
    REFERENCES attribute (workspace_id, id) ON DELETE CASCADE
);

-- When the workspace was last scanned, and the run of the last scan someone asked for.
CREATE TABLE anomaly_scan (
  workspace_id TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  scanned_at   TIMESTAMPTZ,
  run_id       TEXT
);

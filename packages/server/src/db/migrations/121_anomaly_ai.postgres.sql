-- The AI check that can follow a scan for anomalies, and fixes of findings (#569).
ALTER TABLE workspace_ai_config ADD COLUMN anomaly_check BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE workspace_ai_config ADD COLUMN anomaly_check_max_records INTEGER NOT NULL DEFAULT 200;

-- The attribute whose value a finding of the AI check contradicts
ALTER TABLE anomaly ADD COLUMN related_attribute_id TEXT;

-- Records the last AI check left for the next one; null before the first
ALTER TABLE anomaly_scan ADD COLUMN ai_waiting INTEGER;

-- What the model has seen of each record, so that one that has not changed is not paid for again
CREATE TABLE anomaly_ai_check (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_id    TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  checked_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

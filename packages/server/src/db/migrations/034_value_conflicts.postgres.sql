-- Upstream changes that hit a value set by hand, kept for review (#14). One open conflict per address
-- and upstream source; a further change updates it. Closed ones stay as a record of the decision.
-- No foreign key to attribute, so a closed conflict never blocks deleting one.
CREATE TABLE value_conflict (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  attribute_id   TEXT NOT NULL,
  locale         TEXT NOT NULL,
  channel        TEXT NOT NULL,
  source         TEXT NOT NULL,
  manual_value   JSONB NOT NULL,
  upstream_value JSONB NOT NULL,
  job            TEXT,
  status         TEXT NOT NULL
    CHECK (status IN ('open', 'accepted', 'rejected', 'dismissed', 'superseded')),
  resolved_by    TEXT,
  resolved_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX value_conflict_open ON value_conflict
  (workspace_id, entity_id, attribute_id, locale, channel, source) WHERE status = 'open';
CREATE INDEX value_conflict_status ON value_conflict (workspace_id, status, updated_at);
CREATE INDEX value_conflict_entity ON value_conflict (workspace_id, entity_id);

-- What a channel refused of a record, as the channel or a connector reported it (#189). An open
-- rejection blocks the record in the channel's readiness until it is replaced by a new report or
-- dismissed.
CREATE TABLE channel_rejection (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  -- '' when the rejection is not about one locale
  locale       TEXT NOT NULL,
  -- The field of the channel it is about, as the channel names it; null for the whole record
  field        TEXT,
  code         TEXT,
  reason       TEXT NOT NULL CHECK (length(reason) > 0),
  created_at   TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX channel_rejection_entity ON channel_rejection (workspace_id, entity_id, channel_code);
CREATE INDEX channel_rejection_channel ON channel_rejection (workspace_id, channel_code, created_at);

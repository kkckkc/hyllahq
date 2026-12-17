-- How records did in channels, as a channel or a connector reported it (#293). One value per
-- record, channel, locale, kind and day; kept for SIGNAL_RETENTION_DAYS.
CREATE TABLE channel_signal (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  -- '' when the signal is about the whole channel
  locale       TEXT NOT NULL,
  kind         TEXT NOT NULL,
  -- YYYY-MM-DD, which sorts and compares as text
  date         TEXT NOT NULL,
  -- One of the two is set: the text for a listing status, else the number
  value_number DOUBLE PRECISION,
  value_text   TEXT,
  received_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, channel_code, locale, kind, date),
  CHECK ((value_number IS NULL) <> (value_text IS NULL)),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX channel_signal_date ON channel_signal (date);
CREATE INDEX channel_signal_channel ON channel_signal (workspace_id, channel_code);

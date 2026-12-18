-- Alerts when a record does worse in a channel (#296). A rule says which signal of a channel is a
-- problem and who is told; the state remembers which records are in the problem, so that they are
-- told about once and again only after they have recovered.
CREATE TABLE signal_alert_rule (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  kind         TEXT NOT NULL,
  -- NULL for every market and the whole channel
  locale       TEXT,
  -- JSON: a threshold or the listing statuses
  condition    TEXT NOT NULL,
  -- JSON: the ids of the users who are told
  user_ids     TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE
);

CREATE INDEX signal_alert_rule_channel ON signal_alert_rule (workspace_id, channel_code);

CREATE TABLE signal_alert_state (
  rule_id   TEXT NOT NULL REFERENCES signal_alert_rule (id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  -- The market of the signal; '' for the whole channel
  locale    TEXT NOT NULL,
  breached  BOOLEAN NOT NULL,
  -- YYYY-MM-DD of the signal that was last judged
  date      TEXT NOT NULL,
  PRIMARY KEY (rule_id, entity_id, locale),
  FOREIGN KEY (entity_id) REFERENCES entity (id) ON DELETE CASCADE
);

CREATE INDEX signal_alert_state_entity ON signal_alert_state (entity_id);

-- The record a notification is about
ALTER TABLE notification ADD COLUMN entity_id TEXT REFERENCES entity (id) ON DELETE SET NULL;

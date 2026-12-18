-- Digital product passport (#301): a channel with a passport row publishes a passport per record.
-- The attributes of the passport are the channel's attribute mappings; `public` turns the
-- unauthenticated passport page and data on.
CREATE TABLE channel_passport (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  public       INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1)),
  PRIMARY KEY (workspace_id, channel_code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

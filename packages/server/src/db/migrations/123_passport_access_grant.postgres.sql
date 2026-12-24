-- Access codes to the restricted data of a channel's passports (#588). What a code opens follows
-- from the kind of reader. Only a hash of the code is stored. `record_ids` is a JSON list; an
-- empty one is every record of the channel.
CREATE TABLE passport_access_grant (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  name         TEXT NOT NULL CHECK (length(name) > 0),
  audience     TEXT NOT NULL,
  record_ids   TEXT NOT NULL DEFAULT '[]',
  code_hash    TEXT NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  created_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX passport_access_grant_channel ON passport_access_grant (workspace_id, channel_code);

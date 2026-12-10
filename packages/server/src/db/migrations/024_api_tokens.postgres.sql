-- API tokens let a system sign in without a person. They belong to a user and to one workspace,
-- and carry a subset of capabilities. Only a hash of the secret is stored.
CREATE TABLE api_token (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (length(name) > 0),
  token_hash   TEXT NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  -- JSON arrays of names, as the lists are small and only read with the token
  capabilities TEXT NOT NULL,
  catalogs     TEXT NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL,
  expires_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_used_ip TEXT,
  revoked_at   TIMESTAMPTZ
);

CREATE INDEX api_token_user ON api_token (user_id);
CREATE INDEX api_token_workspace ON api_token (workspace_id);

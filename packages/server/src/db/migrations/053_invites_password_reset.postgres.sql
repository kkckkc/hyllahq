-- Email invitations and password reset (#197). Only hashes of the tokens in the links are stored.
CREATE TABLE auth_invite (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  -- JSON: role ids, and roles limited to catalogs, locales or attribute groups
  roles        TEXT NOT NULL,
  scoped_roles TEXT NOT NULL,
  -- Set when the email is sent, as the token only exists then
  token_hash   TEXT UNIQUE,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  invited_by   TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  sent_at      TIMESTAMPTZ,
  send_failed  BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE UNIQUE INDEX auth_invite_pending ON auth_invite (workspace_id, email)
  WHERE status = 'pending';

CREATE TABLE auth_password_reset (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE INDEX auth_password_reset_user ON auth_password_reset (user_id);

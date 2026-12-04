CREATE TABLE app_user (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  email         TEXT,
  display_name  TEXT NOT NULL,
  auth_provider TEXT NOT NULL,
  password_hash TEXT,
  is_active     BOOLEAN NOT NULL,
  is_admin      BOOLEAN NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL,
  last_login_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX app_user_username ON app_user (lower(username));
CREATE UNIQUE INDEX app_user_email ON app_user (lower(email));

CREATE TABLE auth_refresh_session (
  id          TEXT PRIMARY KEY,
  family_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  issued_at   TIMESTAMPTZ NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  replaced_by TEXT,
  revoked_at  TIMESTAMPTZ
);

CREATE INDEX auth_refresh_session_family ON auth_refresh_session (family_id);

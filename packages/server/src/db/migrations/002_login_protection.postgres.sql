CREATE TABLE auth_throttle (
  key               TEXT PRIMARY KEY,
  failures          INTEGER NOT NULL,
  lockouts          INTEGER NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  last_attempt_at   TIMESTAMPTZ,
  locked_until      TIMESTAMPTZ
);

CREATE TABLE auth_security_event (
  id          TEXT PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL,
  type        TEXT NOT NULL,
  username    TEXT NOT NULL,
  user_id     TEXT,
  client_ip   TEXT
);

CREATE INDEX auth_security_event_occurred_at ON auth_security_event (occurred_at);

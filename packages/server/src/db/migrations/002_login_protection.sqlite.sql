CREATE TABLE auth_throttle (
  key               TEXT PRIMARY KEY,
  failures          INTEGER NOT NULL,
  lockouts          INTEGER NOT NULL,
  window_started_at TEXT NOT NULL,
  last_attempt_at   TEXT,
  locked_until      TEXT
);

CREATE TABLE auth_security_event (
  id          TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  type        TEXT NOT NULL,
  username    TEXT NOT NULL,
  user_id     TEXT,
  client_ip   TEXT
);

CREATE INDEX auth_security_event_occurred_at ON auth_security_event (occurred_at);

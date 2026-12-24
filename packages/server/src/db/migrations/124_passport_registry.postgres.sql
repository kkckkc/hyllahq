-- Registration of battery passports in the EU registry (#590). `passport_registry` is how a channel
-- reaches it. The private keys are encrypted; `next_key_*` takes over from `key_*` once a connection
-- test succeeds with it. Batteries added after `auto_since` are registered by themselves.
CREATE TABLE passport_registry (
  workspace_id      TEXT NOT NULL,
  channel_code      TEXT NOT NULL,
  environment       TEXT NOT NULL CHECK (environment IN ('acceptance', 'production')),
  registrant        TEXT NOT NULL CHECK (length(registrant) > 0),
  client_id         TEXT,
  key_id            TEXT,
  key_public        TEXT,
  key_secret        TEXT,
  key_created_at    TIMESTAMPTZ,
  next_key_id       TEXT,
  next_key_public   TEXT,
  next_key_secret   TEXT,
  next_key_created_at TIMESTAMPTZ,
  auto_since        TIMESTAMPTZ,
  connected_at      TIMESTAMPTZ,
  connection_error  TEXT,
  updated_at        TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, channel_code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

-- One request to the registry, stored before it is sent so that a retry repeats it exactly.
CREATE TABLE passport_registry_submission (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  channel_code    TEXT NOT NULL,
  environment     TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('sending', 'processing', 'done')),
  task_id         TEXT,
  attempt         INTEGER NOT NULL,
  polls           INTEGER NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX passport_registry_submission_channel
  ON passport_registry_submission (workspace_id, channel_code, status);

-- The registration of one battery. The registry keeps it for good, so it does not refer to the
-- record and serial item, which can be deleted here. `problems` is a JSON list.
CREATE TABLE passport_registration (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  channel_code    TEXT NOT NULL,
  environment     TEXT NOT NULL,
  record_id       TEXT NOT NULL,
  item_id         TEXT NOT NULL,
  serial          TEXT NOT NULL,
  identifier      TEXT NOT NULL,
  status          TEXT NOT NULL
    CHECK (status IN ('queued', 'submitted', 'registered', 'not_ready', 'failed')),
  registration_id TEXT,
  problems        TEXT NOT NULL DEFAULT '[]',
  submission_id   TEXT,
  created_at      TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  registered_at   TIMESTAMPTZ,
  UNIQUE (workspace_id, environment, item_id),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX passport_registration_channel
  ON passport_registration (workspace_id, channel_code, environment, status, id);
CREATE INDEX passport_registration_record ON passport_registration (workspace_id, record_id);
CREATE INDEX passport_registration_submission ON passport_registration (submission_id);

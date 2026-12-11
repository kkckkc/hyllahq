-- A webhook posts the change feed of a workspace to a URL, in order. It belongs to a user and sees
-- what they see, optionally narrowed further. position is the last change set delivered; the
-- events themselves are read from change_set, entity_change and audit_event.
CREATE TABLE webhook (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  url              TEXT NOT NULL,
  -- Signs deliveries, so it is kept as it is; it gives no access to HyllaHQ
  secret           TEXT NOT NULL,
  topics           JSONB NOT NULL,
  catalogs         JSONB NOT NULL DEFAULT '[]'::jsonb,
  locales          JSONB NOT NULL DEFAULT '[]'::jsonb,
  attribute_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  status           TEXT NOT NULL CHECK (status IN ('active', 'paused', 'failing')),
  status_reason    TEXT,
  position         INTEGER NOT NULL,
  failure_count    INTEGER NOT NULL DEFAULT 0,
  failing_since    TIMESTAMPTZ,
  next_attempt_at  TIMESTAMPTZ NOT NULL,
  last_delivery_at TIMESTAMPTZ,
  last_error       TEXT,
  lease_token      TEXT,
  lease_expires_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL
);

CREATE INDEX webhook_workspace ON webhook (workspace_id, user_id);
CREATE INDEX webhook_due ON webhook (status, next_attempt_at);

-- One row per attempt to deliver, kept for a while to show how a webhook is doing
CREATE TABLE webhook_delivery (
  id             TEXT PRIMARY KEY,
  webhook_id     TEXT NOT NULL REFERENCES webhook (id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('events', 'ping')),
  first_sequence INTEGER,
  last_sequence  INTEGER,
  event_count    INTEGER NOT NULL,
  attempt        INTEGER NOT NULL,
  status_code    INTEGER,
  error          TEXT,
  succeeded      BOOLEAN NOT NULL,
  duration_ms    INTEGER NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX webhook_delivery_webhook ON webhook_delivery (webhook_id, created_at);
CREATE INDEX webhook_delivery_created ON webhook_delivery (created_at);

-- Usage rights of assets (#165): where an asset comes from, its licence and the last day it may be
-- used. Existing assets were uploaded, with a licence nobody has recorded.
ALTER TABLE asset ADD COLUMN source TEXT NOT NULL DEFAULT 'uploaded'
  CHECK (source IN ('uploaded', 'external_dam', 'migrated'));
ALTER TABLE asset ADD COLUMN licence TEXT NOT NULL DEFAULT 'unknown'
  CHECK (licence IN ('owned', 'licensed', 'unknown'));
ALTER TABLE asset ADD COLUMN licence_holder TEXT;
ALTER TABLE asset ADD COLUMN licence_note TEXT;
-- The last day of use, as YYYY-MM-DD
ALTER TABLE asset ADD COLUMN expires_at TEXT;

CREATE INDEX asset_workspace_expires ON asset (workspace_id, expires_at);

-- What a user is told, such as that the rights of an asset are about to expire. A notification is
-- made once for a user and dedupe key.
CREATE TABLE notification (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  asset_id     TEXT REFERENCES asset (id) ON DELETE SET NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  dedupe_key   TEXT NOT NULL,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (user_id, dedupe_key)
);

CREATE INDEX notification_user ON notification (workspace_id, user_id, created_at);

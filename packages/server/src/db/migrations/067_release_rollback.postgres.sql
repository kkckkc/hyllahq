ALTER TABLE channel_release ADD COLUMN snapshot_roots TEXT;
ALTER TABLE channel_release ADD COLUMN rollback_source_id TEXT;

CREATE TABLE target_rollback_state (
  target_id TEXT PRIMARY KEY REFERENCES delivery_target (id) ON DELETE CASCADE,
  state TEXT NOT NULL
);

CREATE TABLE release_delivery_receipt (
  run_id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES channel_release (id) ON DELETE CASCADE,
  target_id TEXT NOT NULL,
  receipt TEXT NOT NULL
);
CREATE INDEX release_delivery_receipt_release ON release_delivery_receipt (release_id);

CREATE TABLE release_rollback_request (
  source_id TEXT NOT NULL REFERENCES channel_release (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  release_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (source_id, user_id, request_key)
);

CREATE TABLE channel_release_watch (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, channel_code, user_id),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

ALTER TABLE notification ADD COLUMN release_channel TEXT;
ALTER TABLE notification ADD COLUMN release_id TEXT REFERENCES channel_release (id) ON DELETE SET NULL;

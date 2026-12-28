-- Releases add to what a target already holds (#698).

-- Of the target and the form a record was sent in, to tell whether it would be sent the same again.
-- Null when it is not known.
ALTER TABLE channel_listing ADD COLUMN layout TEXT;

-- The last full delivery or release each target was sent, so that a release planned before it is
-- checked again. What the target holds of each record is in channel_listing.
CREATE TABLE target_holding (
  target_id TEXT PRIMARY KEY REFERENCES delivery_target (id) ON DELETE CASCADE,
  -- Not a key, as runs are deleted after a while
  run_id    TEXT NOT NULL,
  locale    TEXT NOT NULL
);

-- Renditions that were replaced or are no longer made, but may be linked to by what was sent. The
-- files stay in storage until nothing links to them.
CREATE TABLE asset_rendition_retired (
  file_key       TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL,
  asset_id       TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  channel_code   TEXT NOT NULL,
  rendition_code TEXT NOT NULL,
  content_type   TEXT NOT NULL,
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  size           BIGINT NOT NULL,
  source_sha256  TEXT NOT NULL,
  spec           TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL,
  retired_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX asset_rendition_retired_asset ON asset_rendition_retired (asset_id);
CREATE INDEX asset_rendition_retired_channel ON asset_rendition_retired (workspace_id, channel_code);

-- Uploads the files of assets with a delivery (#740).

-- Where they go, below the folder of the data file
ALTER TABLE delivery_target ADD COLUMN assets_folder TEXT NOT NULL DEFAULT 'assets';

-- A run with assets_only uploads the files of what the target holds, and sends no data
ALTER TABLE delivery_run ADD COLUMN assets_only INTEGER NOT NULL DEFAULT 0 CHECK (assets_only IN (0, 1));
ALTER TABLE delivery_run ADD COLUMN assets_uploaded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery_run ADD COLUMN assets_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery_run ADD COLUMN assets_skipped INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery_run ADD COLUMN assets_failed INTEGER NOT NULL DEFAULT 0;

-- The files each target has, so that they are uploaded once
CREATE TABLE delivery_asset_file (
  target_id   TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  -- A fingerprint of the server, bucket or folder; a file somewhere else does not count
  place       TEXT NOT NULL,
  size        INTEGER NOT NULL,
  -- Not a key, as runs are deleted after a while
  run_id      TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  PRIMARY KEY (target_id, path)
);

-- Originals and language versions that were replaced, but may be sent again by a release or a
-- rollback. The files stay in storage until nothing can.
CREATE TABLE asset_file_retired (
  file_key     TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  asset_id     TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  scope        TEXT NOT NULL,
  retired_at   TEXT NOT NULL
);
CREATE INDEX asset_file_retired_asset ON asset_file_retired (asset_id);

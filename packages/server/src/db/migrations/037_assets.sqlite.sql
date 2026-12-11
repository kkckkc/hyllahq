-- The asset library (#170): images, videos and documents of a workspace. The bytes are kept in
-- file storage under scope 'assets' as file_key, a fresh name for each upload, so a replaced file
-- never shares a name with its successor; a thumbnail, when there is one, is in 'asset-thumbnails'.
CREATE TABLE asset (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  name          TEXT NOT NULL CHECK (length(name) > 0),
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  file_key      TEXT NOT NULL,
  width         INTEGER,
  height        INTEGER,
  duration_ms   INTEGER,
  has_thumbnail INTEGER NOT NULL DEFAULT 0 CHECK (has_thumbnail IN (0, 1)),
  created_by    TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  updated_by    TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX asset_workspace_created ON asset (workspace_id, created_at);
CREATE INDEX asset_workspace_size ON asset (workspace_id, size);
CREATE INDEX asset_workspace_kind ON asset (workspace_id, kind);

-- Free-form tags, kept trimmed and lower case
CREATE TABLE asset_tag (
  asset_id TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  PRIMARY KEY (asset_id, tag)
);

CREATE INDEX asset_tag_tag ON asset_tag (tag);

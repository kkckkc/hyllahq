-- Assets linked from an external DAM (#169). The link row, not `asset.source`, says that an asset is
-- linked: its original is read from the DAM and never stored here.
CREATE TABLE asset_dam_link (
  asset_id     TEXT PRIMARY KEY REFERENCES asset (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  connector    TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  -- Changes when the file in the DAM does
  revision     TEXT NOT NULL,
  -- The tags the DAM gave, as JSON, to tell them from the ones added here
  dam_tags     TEXT NOT NULL,
  synced_at    TEXT NOT NULL,
  missing      BOOLEAN NOT NULL,
  -- Received from another workspace, whose publications keep it up to date
  received     BOOLEAN NOT NULL,
  error        TEXT
);

-- Not unique: a received asset may be of a DAM asset that was linked here as well
CREATE INDEX asset_dam_link_external ON asset_dam_link (workspace_id, connector, external_id);

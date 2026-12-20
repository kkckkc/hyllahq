-- Assets published to another workspace (#406).

ALTER TABLE workspace_publication_version ADD COLUMN asset_count INTEGER;

-- The links and hides made from what is published, as JSON.
ALTER TABLE received_record ADD COLUMN links TEXT;

-- The assets of a version. Their files stay in the storage of the publishing workspace.
CREATE TABLE workspace_publication_asset (
  publication_id TEXT NOT NULL,
  number         INTEGER NOT NULL,
  ordinal        INTEGER NOT NULL,
  source_id      TEXT NOT NULL,
  data           TEXT NOT NULL,
  PRIMARY KEY (publication_id, number, ordinal),
  FOREIGN KEY (publication_id, number)
    REFERENCES workspace_publication_version (publication_id, number) ON DELETE CASCADE
);

-- Which asset of this workspace each asset of another became. No key to the asset, so that one
-- deleted here is not made again.
CREATE TABLE received_asset (
  workspace_id        TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  source_workspace_id TEXT NOT NULL,
  source_id           TEXT NOT NULL,
  asset_id            TEXT NOT NULL,
  -- What was last received, to tell what has been changed here since
  state               TEXT NOT NULL,
  -- Merged into another asset, which keeps its own file and details
  detached            BOOLEAN NOT NULL,
  PRIMARY KEY (workspace_id, source_workspace_id, source_id)
);
CREATE INDEX received_asset_asset ON received_asset (workspace_id, asset_id);

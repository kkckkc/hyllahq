-- A catalog groups an assortment and its merchandising within one workspace.
CREATE TABLE catalog (
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, code)
);

-- A channel belongs to at most one catalog.
ALTER TABLE channel ADD COLUMN catalog_code TEXT;
ALTER TABLE channel
  ADD FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code);

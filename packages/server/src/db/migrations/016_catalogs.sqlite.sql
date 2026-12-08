-- A catalog groups an assortment and its merchandising within one workspace.
CREATE TABLE catalog (
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, code)
);

-- A channel belongs to at most one catalog. SQLite cannot add a composite foreign key to an
-- existing table, so the repository checks that the catalog exists.
ALTER TABLE channel ADD COLUMN catalog_code TEXT;

-- migrate: foreign keys off
-- GS1 GPC classification (#300): a GPC release is a category tree of source 'gpc'.

-- The check on source lists the sources, so the table is rebuilt.
CREATE TABLE category_tree_new (
  workspace_id      TEXT NOT NULL REFERENCES workspace (id),
  code              TEXT NOT NULL CHECK (length(code) > 0),
  label             TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('master', 'channel')),
  catalog_code      TEXT,
  created_at        TEXT NOT NULL,
  source            TEXT CHECK (source IN ('google', 'amazon', 'etim', 'gpc')),
  source_version    TEXT,
  source_hash       TEXT,
  retire_old_ids_on TEXT,
  PRIMARY KEY (workspace_id, code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code),
  CHECK (kind = 'channel' OR catalog_code IS NULL)
);

INSERT INTO category_tree_new (rowid, workspace_id, code, label, kind, catalog_code, created_at,
                               source, source_version, source_hash, retire_old_ids_on)
SELECT rowid, workspace_id, code, label, kind, catalog_code, created_at,
       source, source_version, source_hash, retire_old_ids_on
FROM category_tree;

DROP TABLE category_tree;
ALTER TABLE category_tree_new RENAME TO category_tree;
CREATE UNIQUE INDEX category_tree_master ON category_tree (workspace_id) WHERE kind = 'master';

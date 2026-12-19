-- migrate: foreign keys off
-- ETIM classification (#299). An ETIM release is a category tree of source 'etim' (groups and
-- classes), with the features, values and units of its classes kept beside it.

-- The check on source lists the sources, so the table is rebuilt.
CREATE TABLE category_tree_new (
  workspace_id      TEXT NOT NULL REFERENCES workspace (id),
  code              TEXT NOT NULL CHECK (length(code) > 0),
  label             TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('master', 'channel')),
  catalog_code      TEXT,
  created_at        TEXT NOT NULL,
  source            TEXT CHECK (source IN ('google', 'amazon', 'etim')),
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

CREATE TABLE etim_unit (
  workspace_id TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  abbreviation TEXT NOT NULL,
  PRIMARY KEY (workspace_id, tree_code, code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
    ON DELETE CASCADE
);

CREATE TABLE etim_feature (
  workspace_id TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  PRIMARY KEY (workspace_id, tree_code, code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
    ON DELETE CASCADE
);

CREATE TABLE etim_value (
  workspace_id TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  PRIMARY KEY (workspace_id, tree_code, code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
    ON DELETE CASCADE
);

-- A class is named by its ETIM code, as the class may be retired by a later release.
CREATE TABLE etim_class_feature (
  workspace_id TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  class_code   TEXT NOT NULL,
  feature_code TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('A', 'N', 'L', 'R')),
  unit_code    TEXT,
  sort_order   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, tree_code, class_code, feature_code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
    ON DELETE CASCADE
);

CREATE TABLE etim_class_feature_value (
  workspace_id TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  class_code   TEXT NOT NULL,
  feature_code TEXT NOT NULL,
  value_code   TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, tree_code, class_code, feature_code, value_code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
    ON DELETE CASCADE
);

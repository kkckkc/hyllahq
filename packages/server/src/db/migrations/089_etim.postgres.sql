-- ETIM classification (#299). An ETIM release is a category tree of source 'etim' (groups and
-- classes), with the features, values and units of its classes kept beside it.

ALTER TABLE category_tree DROP CONSTRAINT category_tree_source_check;
ALTER TABLE category_tree ADD CONSTRAINT category_tree_source_check
  CHECK (source IN ('google', 'amazon', 'etim'));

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

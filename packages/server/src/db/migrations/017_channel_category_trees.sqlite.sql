-- migrate: foreign keys off
-- A category tree no longer belongs to one channel. Channels and trees each belong to a catalog or
-- to the workspace, and a channel uses any number of trees, each with a role (navigation or
-- classification). The same tree can serve several channels.
CREATE TABLE channel_category_tree (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('navigation', 'classification')),
  PRIMARY KEY (workspace_id, channel_code, tree_code, role),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code)
);

CREATE INDEX channel_category_tree_tree ON channel_category_tree (workspace_id, tree_code);

INSERT INTO channel_category_tree (workspace_id, channel_code, tree_code, role)
SELECT workspace_id, channel_code, code, 'navigation'
FROM category_tree
WHERE channel_code IS NOT NULL;

-- SQLite cannot drop a column that a foreign key and a check use, so the table is rebuilt.
CREATE TABLE category_tree_new (
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL CHECK (length(code) > 0),
  label        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('master', 'channel')),
  catalog_code TEXT,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code),
  -- The master taxonomy is shared by the whole workspace.
  CHECK (kind = 'channel' OR catalog_code IS NULL)
);

INSERT INTO category_tree_new (workspace_id, code, label, kind, created_at)
SELECT workspace_id, code, label, kind, created_at FROM category_tree;

DROP TABLE category_tree;
ALTER TABLE category_tree_new RENAME TO category_tree;

-- At most one master taxonomy per workspace.
CREATE UNIQUE INDEX category_tree_master ON category_tree (workspace_id) WHERE kind = 'master';

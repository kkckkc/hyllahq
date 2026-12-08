-- A category tree no longer belongs to one channel. Channels and trees each belong to a catalog or
-- to the workspace, and a channel uses any number of trees, each with a role (navigation or
-- classification). The same tree can serve several channels.
ALTER TABLE category_tree ADD COLUMN catalog_code TEXT;
ALTER TABLE category_tree
  ADD FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code);
-- The master taxonomy is shared by the whole workspace.
ALTER TABLE category_tree ADD CHECK (kind = 'channel' OR catalog_code IS NULL);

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

-- Dropping the column also drops its foreign key and check.
ALTER TABLE category_tree DROP COLUMN channel_code;

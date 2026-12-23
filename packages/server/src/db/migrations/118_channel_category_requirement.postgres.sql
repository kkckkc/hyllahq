-- Whether the channel holds back records without a category (#544).
ALTER TABLE channel ADD COLUMN requires_category BOOLEAN NOT NULL DEFAULT FALSE;

-- The categories of a channel's navigation tree that the records of an own category are placed in.
-- A category can have several places in a tree, unlike in an imported taxonomy (category_mapping).
CREATE TABLE category_navigation_mapping (
  workspace_id       TEXT NOT NULL,
  category_id        TEXT NOT NULL,
  target_tree_code   TEXT NOT NULL,
  target_category_id TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL,
  updated_by         TEXT,
  PRIMARY KEY (workspace_id, category_id, target_tree_code, target_category_id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, target_tree_code, target_category_id)
    REFERENCES category (workspace_id, tree_code, id) ON DELETE CASCADE
);
CREATE INDEX category_navigation_mapping_target
  ON category_navigation_mapping (workspace_id, target_tree_code, target_category_id);

-- External category taxonomies (#191): imported read-only trees, mappings from own categories to
-- them, and the changes each new version brought.

-- Set for a tree imported from a channel's taxonomy; such a tree only changes by importing it again.
ALTER TABLE category_tree ADD COLUMN source TEXT CHECK (source IN ('google', 'amazon'));
ALTER TABLE category_tree ADD COLUMN source_version TEXT;
ALTER TABLE category_tree ADD COLUMN source_hash TEXT;
-- The day the channel stops accepting the ids a newer version dropped, when known (YYYY-MM-DD).
ALTER TABLE category_tree ADD COLUMN retire_old_ids_on TEXT;

-- The channel's own id of the category. A category a newer version no longer holds is retired, not
-- deleted, so that mappings and placements keep working until they are moved.
ALTER TABLE category ADD COLUMN external_id TEXT;
ALTER TABLE category ADD COLUMN retired_at TIMESTAMPTZ;

-- The category of an external tree that the records of an own category are placed in.
CREATE TABLE category_mapping (
  workspace_id       TEXT NOT NULL,
  category_id        TEXT NOT NULL,
  target_tree_code   TEXT NOT NULL,
  target_category_id TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL,
  updated_by         TEXT,
  PRIMARY KEY (workspace_id, category_id, target_tree_code),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, target_tree_code, target_category_id)
    REFERENCES category (workspace_id, tree_code, id) ON DELETE CASCADE
);
CREATE INDEX category_mapping_target
  ON category_mapping (workspace_id, target_tree_code, target_category_id);

-- What importing a new version of a tree changed, and the split categories the user chose to keep.
CREATE TABLE taxonomy_update (
  workspace_id TEXT NOT NULL,
  id           TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  from_version TEXT NOT NULL,
  to_version   TEXT NOT NULL,
  changes      JSONB NOT NULL,
  kept         JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, tree_code)
    REFERENCES category_tree (workspace_id, code) ON DELETE CASCADE
);
CREATE INDEX taxonomy_update_tree ON taxonomy_update (workspace_id, tree_code, created_at);

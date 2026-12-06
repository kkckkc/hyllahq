-- Category trees: one master taxonomy plus any number of channel or retailer trees. Categories are
-- for navigation; an entity can be placed in many categories, in the same or in several trees.
CREATE TABLE category_tree (
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL CHECK (length(code) > 0),
  label        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('master', 'channel')),
  channel_code TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code),
  CHECK (kind = 'channel' OR channel_code IS NULL)
);

-- At most one master taxonomy per workspace.
CREATE UNIQUE INDEX category_tree_master ON category_tree (workspace_id) WHERE kind = 'master';

CREATE TABLE category (
  workspace_id TEXT NOT NULL,
  id           TEXT NOT NULL,
  tree_code    TEXT NOT NULL,
  parent_id    TEXT,
  code         TEXT NOT NULL CHECK (length(code) > 0),
  label        TEXT NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, tree_code, id),
  UNIQUE (workspace_id, tree_code, code),
  FOREIGN KEY (workspace_id, tree_code) REFERENCES category_tree (workspace_id, code),
  -- A parent is always in the same tree.
  FOREIGN KEY (workspace_id, tree_code, parent_id) REFERENCES category (workspace_id, tree_code, id)
);

CREATE INDEX category_parent ON category (workspace_id, parent_id);

CREATE TABLE entity_category (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  category_id  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, category_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id)
);

CREATE INDEX entity_category_category ON entity_category (workspace_id, category_id);

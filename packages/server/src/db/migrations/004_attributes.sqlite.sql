CREATE TABLE workspace (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Until workspaces can be managed, everything lives in this one
INSERT INTO workspace (id, name, created_at)
VALUES ('default', 'Default', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE attribute_group (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

CREATE TABLE attribute (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  description  TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN (
                 'text', 'rich_text', 'number', 'measurement', 'select', 'multi_select',
                 'boolean', 'date', 'price', 'asset_reference')),
  config       TEXT NOT NULL,
  group_id     TEXT,
  sort_order   INTEGER NOT NULL,
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id),
  -- Deleting a group clears group_id first; SET NULL would also clear workspace_id
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id)
);

CREATE INDEX attribute_group_idx ON attribute (workspace_id, group_id);

-- The table and entity_reference attribute types. SQLite cannot change a CHECK constraint, so
-- attribute is rebuilt. Foreign keys are checked at commit, by which time the new table is in place.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE attribute_new (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  description  TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN (
                 'text', 'rich_text', 'number', 'measurement', 'select', 'multi_select',
                 'boolean', 'date', 'price', 'asset_reference', 'table', 'entity_reference')),
  config       TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  archived     INTEGER NOT NULL DEFAULT 0,
  localizable  INTEGER NOT NULL DEFAULT 0,
  scopable     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

INSERT INTO attribute_new (id, workspace_id, code, label, description, type, config, sort_order,
  archived, localizable, scopable, created_at, updated_at)
SELECT id, workspace_id, code, label, description, type, config, sort_order, archived,
  localizable, scopable, created_at, updated_at
FROM attribute;

DROP TABLE attribute;
ALTER TABLE attribute_new RENAME TO attribute;

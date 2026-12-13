-- migrate: foreign keys off
-- Plugins add attribute types as `<plugin>.<code>`, so the set of types is no longer closed. The
-- API accepts only installed types. SQLite cannot drop a CHECK constraint, so attribute is rebuilt.
CREATE TABLE attribute_new (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id),
  code          TEXT NOT NULL,
  label         TEXT NOT NULL,
  description   TEXT NOT NULL,
  type          TEXT NOT NULL,
  config        TEXT NOT NULL,
  sort_order    INTEGER NOT NULL,
  archived      INTEGER NOT NULL DEFAULT 0,
  localizable   INTEGER NOT NULL DEFAULT 0,
  scopable      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  scope_kind    TEXT NOT NULL DEFAULT 'global'
    CHECK (scope_kind IN ('global', 'entity_type', 'family', 'plugin')),
  scope_id      TEXT CHECK ((scope_kind = 'global') = (scope_id IS NULL)),
  key_attribute INTEGER NOT NULL DEFAULT 0,
  overridable   INTEGER NOT NULL DEFAULT 0,
  sources       TEXT NOT NULL DEFAULT '["ui","rule:*","*"]',
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

INSERT INTO attribute_new (id, workspace_id, code, label, description, type, config, sort_order,
  archived, localizable, scopable, created_at, updated_at, scope_kind, scope_id, key_attribute,
  overridable, sources)
SELECT id, workspace_id, code, label, description, type, config, sort_order, archived,
  localizable, scopable, created_at, updated_at, scope_kind, scope_id, key_attribute,
  overridable, sources
FROM attribute;

DROP TABLE attribute;
ALTER TABLE attribute_new RENAME TO attribute;

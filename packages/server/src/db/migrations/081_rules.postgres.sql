-- Rules an administrator defines to default, copy and derive values (#32). What the rule does is
-- kept as a document, as it refers to attributes, locales and channels that may be removed.
CREATE TABLE derivation_rule (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_type_id TEXT NOT NULL REFERENCES entity_type (id) ON DELETE CASCADE,
  code           TEXT NOT NULL,
  name           TEXT NOT NULL,
  enabled        BOOLEAN NOT NULL,
  definition     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, code)
);

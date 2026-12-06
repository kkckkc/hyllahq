-- Scope of attributes and groups (global, entity_type, family, plugin). Existing rows are global.
ALTER TABLE attribute ADD COLUMN scope_kind TEXT NOT NULL DEFAULT 'global'
  CHECK (scope_kind IN ('global', 'entity_type', 'family', 'plugin'));
ALTER TABLE attribute ADD COLUMN scope_id TEXT
  CHECK ((scope_kind = 'global') = (scope_id IS NULL));

ALTER TABLE attribute_group ADD COLUMN scope_kind TEXT NOT NULL DEFAULT 'global'
  CHECK (scope_kind IN ('global', 'entity_type', 'family', 'plugin'));
ALTER TABLE attribute_group ADD COLUMN scope_id TEXT
  CHECK ((scope_kind = 'global') = (scope_id IS NULL));

-- Required attributes per channel, set on an entity type or a family. A family's effective
-- requirements are the union of both, so a family can tighten but never loosen: there is no row
-- that means "optional".
CREATE TABLE requirement (
  workspace_id TEXT NOT NULL,
  owner_kind   TEXT NOT NULL CHECK (owner_kind IN ('entity_type', 'family')),
  owner_id     TEXT NOT NULL,
  channel      TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, owner_kind, owner_id, channel, attribute_id),
  FOREIGN KEY (workspace_id, channel) REFERENCES channel (workspace_id, code),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

CREATE INDEX requirement_attribute_idx ON requirement (workspace_id, attribute_id);

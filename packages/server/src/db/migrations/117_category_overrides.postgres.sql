-- Overrides of a smart category's criteria for single records (#548): `pin` keeps a record in that
-- does not match, `exclude` keeps one out that does.
CREATE TABLE category_override (
  workspace_id TEXT NOT NULL,
  category_id  TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('pin', 'exclude')),
  created_at   TIMESTAMPTZ NOT NULL,
  created_by   TEXT,
  PRIMARY KEY (workspace_id, category_id, entity_id),
  FOREIGN KEY (workspace_id, category_id) REFERENCES category (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX category_override_entity ON category_override (workspace_id, entity_id);

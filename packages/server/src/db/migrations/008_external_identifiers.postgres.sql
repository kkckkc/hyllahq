-- Identifiers other systems know an entity by (ERP item number, GTIN, supplier SKU, channel id).
-- An id is unique within its system; the entity may be at any variant level.
CREATE TABLE external_identifier (
  workspace_id TEXT NOT NULL,
  system       TEXT NOT NULL CHECK (length(system) > 0),
  id           TEXT NOT NULL CHECK (length(id) > 0),
  entity_id    TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, system, id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id)
);

CREATE INDEX external_identifier_entity ON external_identifier (workspace_id, entity_id);

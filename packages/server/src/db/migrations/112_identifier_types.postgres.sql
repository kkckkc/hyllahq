-- The external identifiers the records of an entity type can have (#479). The code is the system of
-- the identifiers.
CREATE TABLE entity_type_identifier_type (
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  code           TEXT NOT NULL CHECK (length(code) > 0),
  label          TEXT NOT NULL,
  format         TEXT NOT NULL CHECK (format IN ('text', 'digits', 'gtin')),
  sort_order     INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, entity_type_id, code),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id)
);

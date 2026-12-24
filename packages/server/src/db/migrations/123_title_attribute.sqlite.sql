-- The attribute whose value is the title of the records of an entity type (#573). Types without a
-- row take the first text value, key attributes first.
CREATE TABLE entity_type_title_attribute (
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  attribute_id   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_type_id),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

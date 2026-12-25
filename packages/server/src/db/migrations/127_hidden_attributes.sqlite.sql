-- The attributes that records of an entity type do not have, although they are in a group of the
-- type or of one of its families (#629). Their stored values are kept as dormant values.
CREATE TABLE entity_type_hidden_attribute (
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  attribute_id   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_type_id, attribute_id),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

-- What identifies the records of an entity type to people, instead of their id (#477): the value of
-- an attribute or an external identifier of one type.
CREATE TABLE entity_type_primary_identifier (
  workspace_id         TEXT NOT NULL,
  entity_type_id       TEXT NOT NULL,
  attribute_id         TEXT,
  identifier_type_code TEXT,
  PRIMARY KEY (workspace_id, entity_type_id),
  CHECK ((attribute_id IS NULL) <> (identifier_type_code IS NULL)),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id),
  FOREIGN KEY (workspace_id, entity_type_id, identifier_type_code)
    REFERENCES entity_type_identifier_type (workspace_id, entity_type_id, code)
);

-- The attributes that records of a family do not have, although they are in a group of the family or
-- of its entity type (#632). Their stored values are kept as dormant values.
CREATE TABLE family_hidden_attribute (
  workspace_id TEXT NOT NULL,
  family_id    TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, family_id, attribute_id),
  FOREIGN KEY (workspace_id, family_id) REFERENCES family (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

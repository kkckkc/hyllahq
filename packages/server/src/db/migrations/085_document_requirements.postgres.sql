-- Required compliance documents (#298): the asset role (certificate, test report, ...) a record
-- needs per channel, set on an entity type or a family. As for required attributes, a family's
-- effective requirements are the union of both. A requirement goes with its channel or role.
CREATE TABLE document_requirement (
  workspace_id TEXT NOT NULL,
  owner_kind   TEXT NOT NULL CHECK (owner_kind IN ('entity_type', 'family')),
  owner_id     TEXT NOT NULL,
  channel      TEXT NOT NULL,
  role_code    TEXT NOT NULL,
  PRIMARY KEY (workspace_id, owner_kind, owner_id, channel, role_code),
  FOREIGN KEY (workspace_id, channel) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, role_code) REFERENCES asset_role (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX document_requirement_role_idx ON document_requirement (workspace_id, role_code);

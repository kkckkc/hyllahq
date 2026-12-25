-- Required assets of any kind (#630), in place of required documents (#298): how many assets of a
-- kind a record needs in an asset role per channel, and whether an unmet one blocks readiness or only
-- counts towards quality. A family's effective requirements are the union of its own and its type's,
-- the stricter of the two when both name one. A requirement goes with its channel or role.
CREATE TABLE asset_requirement (
  workspace_id TEXT NOT NULL,
  owner_kind   TEXT NOT NULL CHECK (owner_kind IN ('entity_type', 'family')),
  owner_id     TEXT NOT NULL,
  channel      TEXT NOT NULL,
  role_code    TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  min_count    INTEGER NOT NULL CHECK (min_count >= 1),
  blocking     INTEGER NOT NULL CHECK (blocking IN (0, 1)),
  PRIMARY KEY (workspace_id, owner_kind, owner_id, channel, role_code, kind),
  FOREIGN KEY (workspace_id, channel) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, role_code) REFERENCES asset_role (workspace_id, code) ON DELETE CASCADE
);

INSERT INTO asset_requirement
  (workspace_id, owner_kind, owner_id, channel, role_code, kind, min_count, blocking)
SELECT workspace_id, owner_kind, owner_id, channel, role_code, 'document', 1, 1
FROM document_requirement;

DROP TABLE document_requirement;

CREATE INDEX asset_requirement_role_idx ON asset_requirement (workspace_id, role_code);

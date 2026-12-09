-- The assortment of a catalog: the root records it carries. A record can be in any number of
-- catalogs, and its variants follow the root.
CREATE TABLE catalog_entity (
  workspace_id TEXT NOT NULL,
  catalog_code TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, catalog_code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id)
);

CREATE INDEX catalog_entity_catalog ON catalog_entity (workspace_id, catalog_code, entity_id);

-- Typed relations between entities (associations, bundles and kits). A relation type defines the
-- allowed ends and the attributes each relation carries, such as a quantity. `source_entity_types`,
-- `target_entity_types` and `fields` are JSON; an empty entity type list means any type.
CREATE TABLE relation_type (
  workspace_id          TEXT NOT NULL REFERENCES workspace (id),
  code                  TEXT NOT NULL CHECK (length(code) > 0),
  label                 TEXT NOT NULL,
  source_label          TEXT NOT NULL,
  target_label          TEXT NOT NULL,
  source_entity_types   TEXT NOT NULL DEFAULT '[]',
  target_entity_types   TEXT NOT NULL DEFAULT '[]',
  fields                TEXT NOT NULL DEFAULT '[]',
  unique_endpoint_pair  BOOLEAN NOT NULL DEFAULT FALSE,
  acyclic               BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_at            TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, code)
);

CREATE TABLE entity_relation (
  workspace_id     TEXT NOT NULL,
  id               TEXT NOT NULL,
  type_code        TEXT NOT NULL,
  source_entity_id TEXT NOT NULL,
  target_entity_id TEXT NOT NULL,
  data             TEXT NOT NULL DEFAULT '{}',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, id),
  CHECK (source_entity_id <> target_entity_id),
  FOREIGN KEY (workspace_id, type_code) REFERENCES relation_type (workspace_id, code),
  FOREIGN KEY (workspace_id, source_entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, target_entity_id) REFERENCES entity (workspace_id, id)
);

CREATE INDEX entity_relation_source ON entity_relation (workspace_id, source_entity_id, type_code);
CREATE INDEX entity_relation_target ON entity_relation (workspace_id, target_entity_id, type_code);

-- Attributes can belong to several groups, so membership moves out of attribute.group_id.
-- SQLite cannot drop a column that has a foreign key, so attribute is rebuilt; nothing references
-- it yet.
CREATE TABLE tmp_membership AS
SELECT workspace_id, group_id, id AS attribute_id, sort_order
FROM attribute WHERE group_id IS NOT NULL;

CREATE TABLE attribute_new (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  description  TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN (
                 'text', 'rich_text', 'number', 'measurement', 'select', 'multi_select',
                 'boolean', 'date', 'price', 'asset_reference')),
  config       TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

INSERT INTO attribute_new (id, workspace_id, code, label, description, type, config, sort_order,
  archived, created_at, updated_at)
SELECT id, workspace_id, code, label, description, type, config, sort_order, archived,
  created_at, updated_at
FROM attribute;

DROP TABLE attribute;
ALTER TABLE attribute_new RENAME TO attribute;

CREATE TABLE attribute_group_member (
  workspace_id TEXT NOT NULL,
  group_id     TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, group_id, attribute_id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

CREATE INDEX attribute_group_member_attribute_idx
  ON attribute_group_member (workspace_id, attribute_id);

INSERT INTO attribute_group_member (workspace_id, group_id, attribute_id, sort_order)
SELECT workspace_id, group_id, attribute_id, sort_order FROM tmp_membership;

DROP TABLE tmp_membership;

CREATE TABLE entity_type (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  plugin       TEXT,
  sort_order   INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (workspace_id, code),
  UNIQUE (workspace_id, id)
);

CREATE TABLE family (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  code           TEXT NOT NULL,
  label          TEXT NOT NULL,
  is_default     INTEGER NOT NULL DEFAULT 0,
  sort_order     INTEGER NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (workspace_id, entity_type_id, code),
  UNIQUE (workspace_id, entity_type_id, id),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id)
);

-- Exactly one default family per type
CREATE UNIQUE INDEX family_default_idx ON family (workspace_id, entity_type_id) WHERE is_default = 1;

-- Groups every family of the type includes
CREATE TABLE entity_type_group (
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  group_id       TEXT NOT NULL,
  sort_order     INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, entity_type_id, group_id),
  FOREIGN KEY (workspace_id, entity_type_id) REFERENCES entity_type (workspace_id, id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id)
);

-- Groups added by one family on top of the base groups
CREATE TABLE family_group (
  workspace_id TEXT NOT NULL,
  family_id    TEXT NOT NULL,
  group_id     TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, family_id, group_id),
  FOREIGN KEY (workspace_id, family_id) REFERENCES family (workspace_id, id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id)
);

CREATE TABLE entity (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL,
  entity_type_id TEXT NOT NULL,
  family_id      TEXT NOT NULL,
  parent_id      TEXT,
  status         TEXT NOT NULL CHECK (status IN ('draft', 'active', 'archived')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, entity_type_id, id),
  -- The family must belong to the entity's type, and a parent must be of the same type
  FOREIGN KEY (workspace_id, entity_type_id, family_id)
    REFERENCES family (workspace_id, entity_type_id, id),
  FOREIGN KEY (workspace_id, entity_type_id, parent_id)
    REFERENCES entity (workspace_id, entity_type_id, id)
);

CREATE INDEX entity_type_idx ON entity (workspace_id, entity_type_id, created_at);
CREATE INDEX entity_family_idx ON entity (workspace_id, family_id);
CREATE INDEX entity_parent_idx ON entity (workspace_id, parent_id);

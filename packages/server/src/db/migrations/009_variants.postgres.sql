-- Variant definitions: the levels of a family's variant tree, the axes that tell siblings apart,
-- and the level that owns each attribute. Attributes not listed belong to the root.
CREATE TABLE variant_definition (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  family_id    TEXT NOT NULL,
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, family_id, code),
  FOREIGN KEY (workspace_id, family_id) REFERENCES family (workspace_id, id)
);

-- Depth 1 is the children of the root, 2 their children, and so on
CREATE TABLE variant_level (
  definition_id TEXT NOT NULL REFERENCES variant_definition (id),
  depth         INTEGER NOT NULL CHECK (depth >= 1),
  PRIMARY KEY (definition_id, depth)
);

-- An attribute is owned by one level of a definition, so it is edited at exactly one level
CREATE TABLE variant_level_attribute (
  definition_id TEXT NOT NULL,
  depth         INTEGER NOT NULL,
  attribute_id  TEXT NOT NULL REFERENCES attribute (id),
  role          TEXT NOT NULL CHECK (role IN ('axis', 'attribute')),
  position      INTEGER NOT NULL,
  PRIMARY KEY (definition_id, attribute_id),
  FOREIGN KEY (definition_id, depth) REFERENCES variant_level (definition_id, depth)
);

ALTER TABLE entity ADD COLUMN variant_definition_id TEXT REFERENCES variant_definition (id);
-- The axis values of a variant in a canonical form; siblings cannot share one
ALTER TABLE entity ADD COLUMN axis_key TEXT;

CREATE UNIQUE INDEX entity_sibling_axis_idx ON entity (workspace_id, parent_id, axis_key)
  WHERE parent_id IS NOT NULL AND axis_key IS NOT NULL;

-- The variant level a channel syndicates; null means the root
ALTER TABLE channel ADD COLUMN syndication_level INTEGER CHECK (syndication_level >= 0);

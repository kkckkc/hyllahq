-- Batch and serial-level records (#297). Lots hold identifiers and values per batch or serial item
-- of a product or variant. They live outside `entity`, so that the product list, search and facets
-- never read them however many there are.
CREATE TABLE lot_kind_group (
  workspace_id TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('batch', 'serial')),
  group_id     TEXT NOT NULL,
  sort_order   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, kind, group_id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id)
);

CREATE TABLE lot (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('batch', 'serial')),
  entity_id     TEXT NOT NULL,
  code          TEXT NOT NULL CHECK (length(code) > 0),
  parent_lot_id TEXT,
  status        TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, entity_id, kind, code),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, parent_lot_id) REFERENCES lot (workspace_id, id)
);

CREATE INDEX lot_kind_code_idx ON lot (workspace_id, kind, code);
CREATE INDEX lot_parent_idx ON lot (workspace_id, parent_lot_id);

-- '' means not localised / not channel specific, as in value_candidate. One value per address.
CREATE TABLE lot_value (
  workspace_id TEXT NOT NULL,
  lot_id       TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL DEFAULT '',
  channel      TEXT NOT NULL DEFAULT '',
  value        JSONB NOT NULL,
  number       DOUBLE PRECISION,
  updated_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, lot_id, attribute_id, locale, channel),
  FOREIGN KEY (workspace_id, lot_id) REFERENCES lot (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

-- Identifiers other systems know a lot by (ERP lot id, SSCC). Unique within its system.
CREATE TABLE lot_identifier (
  workspace_id TEXT NOT NULL,
  system       TEXT NOT NULL CHECK (length(system) > 0),
  id           TEXT NOT NULL CHECK (length(id) > 0),
  lot_id       TEXT NOT NULL,
  PRIMARY KEY (workspace_id, system, id),
  FOREIGN KEY (workspace_id, lot_id) REFERENCES lot (workspace_id, id)
);

CREATE INDEX lot_identifier_lot_idx ON lot_identifier (workspace_id, lot_id);

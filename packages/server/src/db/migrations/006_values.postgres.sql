-- One row per source, never one effective value. '' means not localised / not channel specific, so
-- that the primary key is unique in both SQLite and PostgreSQL.
CREATE TABLE value_candidate (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL DEFAULT '',
  channel      TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('active', 'proposed', 'rejected')),
  value        JSONB NOT NULL,
  number       DOUBLE PRECISION,
  actor        TEXT,
  job          TEXT,
  raw_ref      TEXT,
  updated_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, attribute_id, locale, channel, source),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

CREATE INDEX value_candidate_attribute_idx ON value_candidate (workspace_id, attribute_id);

-- Allocated from a locked counter row, so that commit order matches sequence order
CREATE TABLE change_counter (
  workspace_id  TEXT PRIMARY KEY REFERENCES workspace (id),
  last_sequence INTEGER NOT NULL
);

CREATE TABLE change_set (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  sequence     INTEGER NOT NULL,
  actor        TEXT,
  source       TEXT NOT NULL,
  message      TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, sequence)
);

-- Append-only. No foreign keys to entity or attribute, so history outlives them.
CREATE TABLE value_change (
  change_set_id TEXT NOT NULL REFERENCES change_set (id),
  ordinal       INTEGER NOT NULL,
  entity_id     TEXT NOT NULL,
  attribute_id  TEXT NOT NULL,
  locale        TEXT NOT NULL,
  channel       TEXT NOT NULL,
  source        TEXT NOT NULL,
  old_state     TEXT,
  new_state     TEXT,
  old_value     JSONB,
  new_value     JSONB,
  PRIMARY KEY (change_set_id, ordinal)
);

-- Derived from value_candidate, shaped { attribute_id: { "locale|channel": value } }
CREATE TABLE entity_resolved (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  resolved     JSONB NOT NULL,
  PRIMARY KEY (workspace_id, entity_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id)
);

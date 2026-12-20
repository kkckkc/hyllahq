-- Publishing records to another workspace (#400).

-- What a workspace offers or publishes to another. The target is not a key, so that an offer does
-- not tell whether the workspace exists. JSON is kept as text.
CREATE TABLE workspace_publication (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  target_workspace_id TEXT NOT NULL,
  name                TEXT NOT NULL,
  selections          TEXT NOT NULL,
  -- Records held back although a selection has them
  excluded_ids        TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('offered', 'active', 'declined', 'disconnected')),
  auto_apply          BOOLEAN NOT NULL,
  created_by          TEXT NOT NULL,
  -- Who in the receiving workspace versions are applied as when that is automatic
  accepted_by         TEXT,
  created_at          TIMESTAMPTZ NOT NULL,
  updated_at          TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, target_workspace_id),
  CHECK (workspace_id <> target_workspace_id)
);
CREATE INDEX workspace_publication_target ON workspace_publication (target_workspace_id);

CREATE TABLE workspace_publication_version (
  publication_id     TEXT NOT NULL REFERENCES workspace_publication (id) ON DELETE CASCADE,
  number             INTEGER NOT NULL,
  created_by         TEXT NOT NULL,
  token_id           TEXT,
  created_at         TIMESTAMPTZ NOT NULL,
  capture_run_id     TEXT,
  captured_at        TIMESTAMPTZ,
  model              TEXT,
  notes              TEXT NOT NULL,
  selected_records   INTEGER,
  referenced_records INTEGER,
  apply_run_id       TEXT,
  apply_token_id     TEXT,
  applied_at         TIMESTAMPTZ,
  PRIMARY KEY (publication_id, number)
);

-- The records of a version, each with what it needs to be made in the other workspace.
CREATE TABLE workspace_publication_item (
  publication_id TEXT NOT NULL,
  number         INTEGER NOT NULL,
  ordinal        INTEGER NOT NULL,
  source_id      TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('selected', 'dependency')),
  hash           TEXT NOT NULL,
  data           TEXT NOT NULL,
  PRIMARY KEY (publication_id, number, ordinal),
  FOREIGN KEY (publication_id, number)
    REFERENCES workspace_publication_version (publication_id, number) ON DELETE CASCADE
);

-- Which record of this workspace each record of another became. No key to the record, so that one
-- deleted here is not made again.
CREATE TABLE received_record (
  workspace_id        TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  source_workspace_id TEXT NOT NULL,
  source_id           TEXT NOT NULL,
  entity_id           TEXT NOT NULL,
  role                TEXT NOT NULL CHECK (role IN ('selected', 'dependency')),
  -- What was last applied without errors
  hash                TEXT,
  withdrawn_at        TIMESTAMPTZ,
  status_before       TEXT,
  -- Merged into a record that already receives another one, which alone updates it
  detached            BOOLEAN NOT NULL,
  PRIMARY KEY (workspace_id, source_workspace_id, source_id)
);
CREATE INDEX received_record_entity ON received_record (workspace_id, entity_id);

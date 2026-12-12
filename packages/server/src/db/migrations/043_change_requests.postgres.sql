-- Proposed changes to the values of a record, held until an approver accepts them (#30). A draft
-- is private to its author. No foreign key to attribute, so a closed request never blocks
-- deleting one. A value of null in an item removes the value set by hand.
CREATE TABLE change_request (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  entity_id        TEXT NOT NULL,
  title            TEXT NOT NULL,
  status           TEXT NOT NULL
    CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'withdrawn')),
  author           TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  submitted_at     TIMESTAMPTZ,
  decided_by       TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at       TIMESTAMPTZ,
  decision_comment TEXT,
  created_at       TIMESTAMPTZ NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX change_request_status ON change_request (workspace_id, status, updated_at);
CREATE INDEX change_request_entity ON change_request (workspace_id, entity_id);

CREATE TABLE change_request_item (
  request_id   TEXT NOT NULL REFERENCES change_request (id) ON DELETE CASCADE,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL,
  value        JSONB NOT NULL,
  base_value   JSONB NOT NULL,
  PRIMARY KEY (request_id, attribute_id, locale, channel)
);

ALTER TABLE notification ADD COLUMN change_request_id TEXT
  REFERENCES change_request (id) ON DELETE SET NULL;

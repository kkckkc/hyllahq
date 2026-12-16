-- Discussions of a record, or of one of its values (#181). A thread with no attribute is about
-- the record. No foreign key to attribute, so a thread never blocks deleting one. An empty
-- locale or channel is a value that is not scoped by it.
CREATE TABLE comment_thread (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  attribute_id TEXT,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL,
  created_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  resolved_by  TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  resolved_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX comment_thread_entity ON comment_thread (workspace_id, entity_id);

CREATE TABLE comment (
  id         TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL REFERENCES comment_thread (id) ON DELETE CASCADE,
  author     TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  body       TEXT NOT NULL,
  -- JSON: the ids of the users mentioned in the body
  mentions   TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX comment_thread_comments ON comment (thread_id, created_at);

ALTER TABLE notification ADD COLUMN comment_thread_id TEXT
  REFERENCES comment_thread (id) ON DELETE SET NULL;

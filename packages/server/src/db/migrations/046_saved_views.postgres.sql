-- Record lists saved under a name (#180): their filters and columns, private to the maker or
-- shared with the workspace.
CREATE TABLE saved_view (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  entity_type_id TEXT NOT NULL,
  name           TEXT NOT NULL,
  visibility     TEXT NOT NULL CHECK (visibility IN ('private', 'workspace')),
  query          JSONB NOT NULL,
  columns        JSONB,
  created_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workspace_id, entity_type_id)
    REFERENCES entity_type (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX saved_view_workspace ON saved_view (workspace_id, entity_type_id);

-- Who wants to hear when the matches of a view change, and what they matched last. No match ids
-- means there is nothing to compare with yet.
CREATE TABLE saved_view_watch (
  view_id    TEXT NOT NULL REFERENCES saved_view (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  match_ids  JSONB,
  checked_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (view_id, user_id)
);

ALTER TABLE notification ADD COLUMN view_id TEXT REFERENCES saved_view (id) ON DELETE SET NULL;

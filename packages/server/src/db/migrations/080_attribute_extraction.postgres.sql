-- The file an extracted value was read from, and tags AI providers propose for assets (#53).
-- The source has no foreign key and keeps the name, so that where an accepted value came from
-- is still told after the file is deleted.
ALTER TABLE ai_proposal ADD COLUMN source_asset_id TEXT;
ALTER TABLE ai_proposal ADD COLUMN source_name TEXT;
ALTER TABLE ai_proposal ADD COLUMN source_evidence TEXT;
CREATE INDEX ai_proposal_source ON ai_proposal (workspace_id, source_asset_id);

CREATE TABLE ai_tag_proposal (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  asset_id     TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  tag          TEXT NOT NULL,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  input        JSONB NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'replaced')),
  requested_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  decided_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ
);

-- One provider proposes a tag for an asset at most once at a time
CREATE UNIQUE INDEX ai_tag_proposal_open
  ON ai_tag_proposal (workspace_id, asset_id, tag, provider)
  WHERE status = 'proposed';
CREATE INDEX ai_tag_proposal_status ON ai_tag_proposal (workspace_id, status, created_at, id);
CREATE INDEX ai_tag_proposal_asset ON ai_tag_proposal (asset_id);
